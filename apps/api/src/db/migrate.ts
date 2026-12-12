import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { createDb, type Db } from "./client";

export const MIGRATIONS_DIR = fileURLToPath(new URL("../../drizzle", import.meta.url));

export function runMigrations(db: Db): void {
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
}

if (import.meta.main) {
  const path = process.env.HUSH_DB_PATH ?? "./data/hush.db";
  const db = createDb(path, process.env.NODE_ENV === "production");
  runMigrations(db);
  db.$client.close();
  console.log(`migrations applied to ${path}`);
}
