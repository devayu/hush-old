import { Database } from "bun:sqlite";
import { hkdfSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { S3Client } from "bun";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { loadConfig } from "./config";
import { verifyCanaries } from "./crypto/canary";
import { openRaw, openSecret, sealRaw } from "./crypto/envelope";
import { type MasterKeys, masterKeys } from "./crypto/master";
import { openWithRecovery, sealForRecovery } from "./crypto/recovery";
import { createVault } from "./crypto/vault";
import { createDb, type Db } from "./db/client";
import * as schema from "./db/schema";
import type { Logger } from "./log";

const context = new TextEncoder().encode("hush/v1/database-backup");
/** Marks a backup with its own key. Older ones are locked with a key derived from a local master key. */
const MAGIC = new TextEncoder().encode("HUSHBAK2");
/** Environments opened in full by each hourly backup. A restore opens all of them. */
const SAMPLE = 20;

type Header = { masterKeyId: string; wrappedKey: string; recoveryWrappedKey: string | null };

async function temporary<T>(fn: (file: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "hush-backup-"));
  try {
    return await fn(join(dir, "snapshot.db"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Checks the file and that its values open: all of them, or those of `sample` random environments. */
async function verify(file: string, keys: MasterKeys, sample?: number) {
  const sqlite = new Database(file, { readonly: true });
  try {
    const db = drizzle({ client: sqlite, schema });
    const result = sqlite.query("PRAGMA integrity_check").values();
    if (result.length !== 1 || result[0]?.[0] !== "ok" || sqlite.query("PRAGMA foreign_key_check").get())
      throw new Error("Invalid backup database");
    if (!keys.recoveryPrivate) await verifyCanaries(db, keys);
    const all = db.select().from(schema.environments).orderBy(sql`random()`).all();
    const vault = createVault(db, keys);
    for (const env of sample === undefined ? all : all.slice(0, sample)) {
      await vault.read({ orgId: env.orgId, environmentId: env.id }, (kr) => {
        for (const table of [schema.secrets, schema.secretVersions]) {
          for (const row of db.select().from(table).where(eq(table.environmentId, env.id)).all()) {
            if (row.encAlg !== 1) throw new Error("Unknown secret format");
            openSecret({ ...row, encAlg: 1 }, { ...row, secretId: "secretId" in row ? row.secretId : row.id }, kr);
          }
        }
      });
    }
  } finally {
    sqlite.close();
  }
}

export function snapshot(db: Db, keys: MasterKeys): Promise<Uint8Array> {
  return temporary(async (file) => {
    db.$client.query("VACUUM INTO ?").run(file);
    await verify(file, keys, SAMPLE);
    const key = crypto.getRandomValues(new Uint8Array(32));
    const header: Header = {
      masterKeyId: keys.primary.id,
      wrappedKey: Buffer.from(await keys.primary.wrap(key, context)).toString("base64"),
      recoveryWrappedKey: keys.recovery
        ? Buffer.from(sealForRecovery(keys.recovery, key, context)).toString("base64")
        : null,
    };
    const head = new TextEncoder().encode(JSON.stringify(header));
    const size = new Uint8Array(4);
    new DataView(size.buffer).setUint32(0, head.length);
    const sealed = sealRaw(key, readFileSync(file), context);
    key.fill(0);
    return new Uint8Array(Buffer.concat([MAGIC, size, head, sealed]));
  });
}

async function openBackup(blob: Uint8Array, keys: MasterKeys): Promise<Uint8Array> {
  if (Buffer.from(blob.subarray(0, MAGIC.length)).equals(MAGIC)) {
    const start = MAGIC.length + 4;
    const end = start + new DataView(blob.buffer, blob.byteOffset + MAGIC.length, 4).getUint32(0);
    const header = JSON.parse(new TextDecoder().decode(blob.subarray(start, end))) as Header;
    const master = keys.byId.get(header.masterKeyId);
    let key: Uint8Array | undefined;
    if (keys.recoveryPrivate && header.recoveryWrappedKey)
      key = openWithRecovery(keys.recoveryPrivate, Buffer.from(header.recoveryWrappedKey, "base64"), context);
    else if (master) key = await master.unwrap(new Uint8Array(Buffer.from(header.wrappedKey, "base64")), context);
    if (key) return openRaw(key, blob.subarray(end), context);
  }
  for (const key of keys.local.keys.values()) {
    try {
      return openRaw(new Uint8Array(hkdfSync("sha256", key, new Uint8Array(), context, 32)), blob, context);
    } catch {
      // Backups may predate a key rotation.
    }
  }
  throw new Error("Backup authentication failed");
}

export async function restore(blob: Uint8Array, keys: MasterKeys, destination: string) {
  const data = await openBackup(blob, keys).catch(() => {
    throw new Error("Backup authentication failed");
  });
  await temporary(async (file) => {
    writeFileSync(file, data, { mode: 0o600 });
    await verify(file, keys);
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

export function scheduleBackups(db: Db, keys: MasterKeys, log: Logger) {
  const store = backupStore();
  let busy = false;
  const save = async () => {
    if (busy) return;
    busy = true;
    try {
      const slot = Math.floor(Date.now() / 86400000) % 14;
      const name = `daily/${slot}.backup`;
      await store.write(name, await snapshot(db, keys));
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
  const [cmd, object, destination, recoveryFile] = process.argv.slice(2);
  const config = loadConfig();
  const keys = masterKeys(config);
  if (cmd === "restore" && recoveryFile) keys.recoveryPrivate = readFileSync(recoveryFile, "utf8").trim();
  const store = backupStore();
  if (cmd === "restore" && object && destination) {
    await restore(await store.file(object).bytes(), keys, destination);
    console.log("Backup authenticated, verified and restored");
  } else if (cmd === "save" && object) {
    const db = createDb(config.dbPath, true);
    try {
      await store.write(object, await snapshot(db, keys));
    } finally {
      db.$client.close();
    }
    console.log("Backup saved");
  } else if (cmd === "list") {
    for (const obj of (await store.list()).contents ?? []) console.log(obj.lastModified, obj.key);
  } else throw new Error("Usage: backup.ts list | save <object> | restore <object> <new file> [recovery key file]");
}
