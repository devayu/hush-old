import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { createDb, type Db } from "./client";

export const MIGRATIONS_DIR = fileURLToPath(new URL("../../drizzle", import.meta.url));

export function runMigrations(db: Db): void {
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
}

if (import.meta.main) {
  const path = process.env.QUICKIE_DB_PATH ?? "./data/quickie.db";
  const db = createDb(path);
  runMigrations(db);
  db.$client.close();
  console.log(`migrations applied to ${path}`);
}
