import { eq, notInArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { environmentKeys, kekCanary, secrets, secretVersions } from "../db/schema";
import { DecryptError } from "./envelope";
import type { MasterKey, MasterKeys } from "./master";

const PLAINTEXT = "hush-kek-canary";
const enc = new TextEncoder();
const dec = new TextDecoder();

function canaryAad(kekId: string): Uint8Array {
  return enc.encode(`hush/v1|canary|${kekId}`);
}

export class CanaryMismatchError extends Error {
  override name = "CanaryMismatchError";
  constructor() {
    super("kek_canary_mismatch");
  }
}

async function opens(master: MasterKey, blob: Uint8Array): Promise<boolean> {
  try {
    return dec.decode(await master.unwrap(new Uint8Array(blob), canaryAad(master.id))) === PLAINTEXT;
  } catch (e) {
    if (e instanceof DecryptError) return false;
    throw e;
  }
}

/** Verify all master keys needed by live and historical rows before accepting any new one. */
export async function verifyCanaries(db: Db, keys: MasterKeys, allowEmpty = false): Promise<void> {
  const rows = db.select().from(kekCanary).all();
  const verified = new Set<string>();
  for (const row of rows) {
    const master = keys.byId.get(row.kekId);
    if (!master) continue;
    if (!(await opens(master, row.ciphertext))) throw new CanaryMismatchError();
    verified.add(row.kekId);
  }
  if (!verified.size && (rows.length || !allowEmpty)) throw new CanaryMismatchError();
  const needed = db.selectDistinct({ id: environmentKeys.masterKeyId }).from(environmentKeys).all();
  for (const table of [secrets, secretVersions]) needed.push(...legacyKeyIds(db, table));
  if (needed.some(({ id }) => !verified.has(id))) throw new CanaryMismatchError();
}

/** Master keys that lock rows directly, from before environments had their own key. */
function legacyKeyIds(db: Db, table: typeof secrets | typeof secretVersions): { id: string }[] {
  const ownKeys = db.select({ id: environmentKeys.id }).from(environmentKeys);
  return db.selectDistinct({ id: table.kekId }).from(table).where(notInArray(table.kekId, ownKeys)).all();
}

export async function checkCanaries(db: Db, keys: MasterKeys): Promise<void> {
  await verifyCanaries(db, keys, true);
  for (const master of keys.byId.values()) await writeCanary(db, master);
}

export async function writeCanary(db: Db, master: MasterKey): Promise<void> {
  if (db.select().from(kekCanary).where(eq(kekCanary.kekId, master.id)).get()) return;
  const blob = await master.wrap(enc.encode(PLAINTEXT), canaryAad(master.id));
  db.insert(kekCanary)
    .values({ kekId: master.id, ciphertext: Buffer.from(blob), createdAt: new Date() })
    .onConflictDoNothing()
    .run();
  // Two processes may start at once. Only the key that wrote the stored canary may go on.
  if (!(await primaryCanaryOk(db, master))) throw new CanaryMismatchError();
}

/** Decrypts the canary of one master key. */
export async function primaryCanaryOk(db: Db, master: MasterKey): Promise<boolean> {
  const row = db.select().from(kekCanary).where(eq(kekCanary.kekId, master.id)).get();
  return !!row && (await opens(master, row.ciphertext));
}
