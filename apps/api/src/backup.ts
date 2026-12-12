import { Database } from "bun:sqlite";
import { hkdfSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { S3Client } from "bun";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { loadConfig } from "./config";
import { verifyCanaries } from "./crypto/canary";
import { openRaw, openSecret, sealRaw } from "./crypto/envelope";
import { type Keyring, primaryKey } from "./crypto/keyring";
import { createDb, type Db } from "./db/client";
import * as schema from "./db/schema";
import type { Logger } from "./log";

const context = new TextEncoder().encode("hush/v1/database-backup");

function backupKey(key: Uint8Array) {
  return new Uint8Array(hkdfSync("sha256", key, new Uint8Array(), context, 32));
}

function temporary<T>(fn: (file: string) => T) {
  const dir = mkdtempSync(join(tmpdir(), "hush-backup-"));
  try {
    return fn(join(dir, "snapshot.db"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function verify(file: string, kr: Keyring) {
  const sqlite = new Database(file, { readonly: true });
  try {
    const db = drizzle({ client: sqlite, schema });
    const result = sqlite.query("PRAGMA integrity_check").values();
    if (result.length !== 1 || result[0]?.[0] !== "ok" || sqlite.query("PRAGMA foreign_key_check").get())
      throw new Error("Invalid backup database");
    verifyCanaries(db, kr);
    for (const table of [schema.secrets, schema.secretVersions]) {
      for (const row of db.select().from(table).all()) {
        if (row.encAlg !== 1) throw new Error("Unknown secret format");
        openSecret({ ...row, encAlg: 1 }, { ...row, secretId: "secretId" in row ? row.secretId : row.id }, kr);
      }
    }
  } finally {
    sqlite.close();
  }
}

export function snapshot(db: Db, kr: Keyring) {
  return temporary((file) => {
    db.$client.query("VACUUM INTO ?").run(file);
    verify(file, kr);
    return sealRaw(backupKey(primaryKey(kr)), readFileSync(file), context);
  });
}

export function restore(blob: Uint8Array, kr: Keyring, destination: string) {
  let bytes: Uint8Array | undefined;
  for (const key of kr.keys.values()) {
    try {
      bytes = openRaw(backupKey(key), blob, context);
      break;
    } catch {
      // Backups may predate a key rotation.
    }
  }
  if (!bytes) throw new Error("Backup authentication failed");
  const data = bytes;
  temporary((file) => {
    writeFileSync(file, data, { mode: 0o600 });
    verify(file, kr);
    writeFileSync(destination, data, { mode: 0o600, flag: "wx" });
  });
}

export function backupStore() {
  const env = process.env;
  const bucket = env.HUSH_BACKUP_BUCKET;
  const endpoint = env.HUSH_BACKUP_ENDPOINT;
  const accessKeyId = env.HUSH_BACKUP_ACCESS_KEY;
  const secretAccessKey = env.HUSH_BACKUP_SECRET_KEY;
  if (!bucket || !endpoint?.startsWith("https://") || !accessKeyId || !secretAccessKey)
    throw new Error("Missing backup configuration");
  return new S3Client({
    bucket,
    endpoint: endpoint.replace("https://", `https://${bucket}.`),
    accessKeyId,
    secretAccessKey,
    region: env.HUSH_BACKUP_REGION ?? "auto",
    virtualHostedStyle: true,
  });
}

export function scheduleBackups(db: Db, kr: Keyring, log: Logger) {
  const store = backupStore();
  let busy = false;
  const save = async () => {
    if (busy) return;
    busy = true;
    try {
      const slot = Math.floor(Date.now() / 86400000) % 14;
      const name = `daily/${slot}.backup`;
      await store.write(name, snapshot(db, kr));
      log.info("backup_saved", { slot });
    } catch {
      log.error("backup_failed");
    } finally {
      busy = false;
    }
  };
  void save();
  setInterval(save, 3600000).unref();
}

if (import.meta.main) {
  const [cmd, object, destination] = process.argv.slice(2);
  const config = loadConfig();
  const store = backupStore();
  if (cmd === "restore" && object && destination) {
    restore(await store.file(object).bytes(), config.masterKeys, destination);
    console.log("Backup authenticated, verified and restored");
  } else if (cmd === "save" && object) {
    const db = createDb(config.dbPath, true);
    try {
      await store.write(object, snapshot(db, config.masterKeys));
    } finally {
      db.$client.close();
    }
    console.log("Backup saved");
  } else if (cmd === "list") {
    for (const obj of (await store.list()).contents ?? []) console.log(obj.lastModified, obj.key);
  } else throw new Error("Usage: backup.ts list | save <object> | restore <object> <new file>");
}
