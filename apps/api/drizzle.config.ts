import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./apps/api/src/db/schema.ts",
  out: "./apps/api/drizzle",
  dbCredentials: { url: process.env.HUSH_DB_PATH ?? "./data/quickie.db" },
  strict: true,
  verbose: true,
});
