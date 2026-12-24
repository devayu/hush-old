import { Database } from "bun:sqlite";
import { mkdirSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { type BunSQLiteDatabase, drizzle } from "drizzle-orm/bun-sqlite";
import * as schema from "./schema";

export type Db = BunSQLiteDatabase<typeof schema> & { $client: Database };

/** Open (or create) the SQLite file with the F4 pragmas. `:memory:` for tests. */
export function createDb(path: string, mustExist = false): Db {
  if (mustExist && !statSync(path, { throwIfNoEntry: false })?.size)
    throw new Error("Missing or empty vault. Initialize or restore it before starting.");
  if (!mustExist && path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path, { create: !mustExist, readwrite: true, strict: true });
  if (mustExist) {
    try {
      if (!sqlite.query("SELECT 1 FROM kek_canary LIMIT 1").get()) throw new Error("Uninitialized vault");
    } catch (err) {
      sqlite.close();
      throw err;
    }
  }
  // First, so the next line already waits for another process that is writing.
  sqlite.exec("PRAGMA busy_timeout = 5000;");
  sqlite.exec("PRAGMA journal_mode = WAL;");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec("PRAGMA synchronous = NORMAL;");
  // Overwrite deleted rows with zeros, so a stolen file does not hold what its owner deleted.
  sqlite.exec("PRAGMA secure_delete = ON;");
  const db = drizzle({ client: sqlite, schema }) as Db;
  // Take the write lock at the start. A transaction that reads first and writes later cannot wait for another
  // process, such as an admin command: SQLite fails it at once with "database is locked".
  const transaction = db.transaction.bind(db);
  db.transaction = (run, config) => transaction(run, { behavior: "immediate", ...config });
  return db;
}
