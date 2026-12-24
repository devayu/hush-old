import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "../src/db/client";
import { runMigrations } from "../src/db/migrate";
import { users } from "../src/db/schema";

test("a transaction locks out other writers from its first line, so its later writes cannot fail", () => {
  const dir = mkdtempSync(join(tmpdir(), "hush-db-"));
  const path = join(dir, "hush.db");
  const [api, admin] = [createDb(path), createDb(path)];
  try {
    runMigrations(api);
    admin.$client.exec("PRAGMA busy_timeout = 0;");
    const write = () => admin.$client.exec("CREATE TABLE other (id INTEGER)");
    api.transaction((tx) => {
      tx.select().from(users).all();
      expect(write).toThrow("database is locked");
    });
    expect(write).not.toThrow();
  } finally {
    api.$client.close();
    admin.$client.close();
    rmSync(dir, { recursive: true });
  }
});
