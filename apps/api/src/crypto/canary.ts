import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { kekCanary, secrets, secretVersions } from "../db/schema";
import { DecryptError, openRaw, sealRaw } from "./envelope";
import type { Keyring } from "./keyring";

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

function verify(kekId: string, kek: Uint8Array, blob: Uint8Array): void {
  const plain = openRaw(kek, blob, canaryAad(kekId));
  if (dec.decode(plain) !== PLAINTEXT) throw new DecryptError();
}

/** Verify all keys needed by live and historical rows before accepting any new key. */
export function verifyCanaries(db: Db, kr: Keyring, allowEmpty = false): void {
  const rows = db.select().from(kekCanary).all();
  const verified = new Set<string>();
  for (const row of rows) {
    const key = kr.keys.get(row.kekId);
    if (!key) continue;
    try {
      verify(row.kekId, key, new Uint8Array(row.ciphertext));
      verified.add(row.kekId);
    } catch {
      throw new CanaryMismatchError();
    }
  }
  if (!verified.size && (rows.length || !allowEmpty)) throw new CanaryMismatchError();
  for (const table of [secrets, secretVersions]) {
    for (const { id } of db.selectDistinct({ id: table.kekId }).from(table).all()) {
      if (!verified.has(id)) throw new CanaryMismatchError();
    }
  }
}

export function checkCanaries(db: Db, kr: Keyring): void {
  verifyCanaries(db, kr, true);
  for (const [kekId, kek] of kr.keys) {
    if (db.select().from(kekCanary).where(eq(kekCanary.kekId, kekId)).get()) continue;
    const blob = sealRaw(kek, enc.encode(PLAINTEXT), canaryAad(kekId));
    db.insert(kekCanary)
      .values({ kekId, ciphertext: Buffer.from(blob), createdAt: new Date() })
      .run();
  }
}

/** Live decrypt of the primary canary, used by `/healthz` on every call. */
export function primaryCanaryOk(db: Db, kr: Keyring): boolean {
  try {
    const kek = kr.keys.get(kr.primaryId);
    if (!kek) return false;
    const row = db.select().from(kekCanary).where(eq(kekCanary.kekId, kr.primaryId)).get();
    if (!row) return false;
    verify(kr.primaryId, kek, new Uint8Array(row.ciphertext));
    return true;
  } catch {
    return false;
  }
}
