import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { kekCanary } from "../db/schema";
import { DecryptError, openRaw, sealRaw } from "./envelope";
import type { Keyring } from "./keyring";

const PLAINTEXT = "quickie-kek-canary";
const enc = new TextEncoder();
const dec = new TextDecoder();

function canaryAad(kekId: string): Uint8Array {
  return enc.encode(`quickie/v1|canary|${kekId}`);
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

/**
 * Boot check: for every keyring key, decrypt its canary row (creating it when missing).
 * Throws `CanaryMismatchError` on any failure; the caller starts in locked mode.
 */
export function checkCanaries(db: Db, kr: Keyring): void {
  for (const [kekId, kek] of kr.keys) {
    const row = db.select().from(kekCanary).where(eq(kekCanary.kekId, kekId)).get();
    if (!row) {
      const blob = sealRaw(kek, enc.encode(PLAINTEXT), canaryAad(kekId));
      db.insert(kekCanary)
        .values({ kekId, ciphertext: Buffer.from(blob), createdAt: new Date() })
        .run();
      continue;
    }
    try {
      verify(kekId, kek, new Uint8Array(row.ciphertext));
    } catch {
      throw new CanaryMismatchError();
    }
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
