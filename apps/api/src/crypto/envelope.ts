import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { type Keyring, primaryKey } from "./keyring";

export type AadCtx = {
  orgId: string;
  projectId: string;
  environmentId: string;
  secretId: string;
  key: string;
  version: number;
};

export type Sealed = { ciphertext: Uint8Array; wrappedDek: Uint8Array; kekId: string; encAlg: 1 };

/** Deliberately carries no detail about which step failed. */
export class DecryptError extends Error {
  override name = "DecryptError";
  constructor() {
    super("decryption failed");
  }
}

const NONCE = 24;
const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });

function rand(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n));
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

export function secretAad(ctx: AadCtx): Uint8Array {
  return enc.encode(
    `quickie/v1|${[ctx.orgId, ctx.projectId, ctx.environmentId, ctx.secretId, ctx.key, ctx.version].join("|")}`,
  );
}

function dekAad(aad: Uint8Array, kekId: string): Uint8Array {
  return concat(aad, enc.encode(`|dek|${kekId}`));
}

/** Nonce-prefixed XChaCha20-Poly1305 seal. */
export function sealRaw(key: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): Uint8Array {
  const nonce = rand(NONCE);
  return concat(nonce, xchacha20poly1305(key, nonce, aad).encrypt(plaintext));
}

/** Inverse of `sealRaw`; throws `DecryptError` on any failure. */
export function openRaw(key: Uint8Array, blob: Uint8Array, aad: Uint8Array): Uint8Array {
  if (blob.length < NONCE + 16) throw new DecryptError();
  try {
    return xchacha20poly1305(key, blob.subarray(0, NONCE), aad).decrypt(blob.subarray(NONCE));
  } catch {
    throw new DecryptError();
  }
}

export function sealSecret(value: string, ctx: AadCtx, kr: Keyring): Sealed {
  const aad = secretAad(ctx);
  const dek = rand(32);
  try {
    const ciphertext = sealRaw(dek, enc.encode(value), aad);
    const wrappedDek = sealRaw(primaryKey(kr), dek, dekAad(aad, kr.primaryId));
    return { ciphertext, wrappedDek, kekId: kr.primaryId, encAlg: 1 };
  } finally {
    dek.fill(0);
  }
}

function unwrapDek(s: Sealed, aad: Uint8Array, kr: Keyring): Uint8Array {
  const kek = kr.keys.get(s.kekId);
  if (!kek || s.encAlg !== 1) throw new DecryptError();
  return openRaw(kek, s.wrappedDek, dekAad(aad, s.kekId));
}

export function openSecret(s: Sealed, ctx: AadCtx, kr: Keyring): string {
  const aad = secretAad(ctx);
  const dek = unwrapDek(s, aad, kr);
  try {
    const plain = openRaw(dek, s.ciphertext, aad);
    try {
      return dec.decode(plain);
    } catch {
      throw new DecryptError();
    } finally {
      plain.fill(0);
    }
  } finally {
    dek.fill(0);
  }
}

/** Re-wrap the DEK under the primary KEK; the value ciphertext is untouched. */
export function rewrapDek(s: Sealed, ctx: AadCtx, kr: Keyring): Sealed {
  const aad = secretAad(ctx);
  const dek = unwrapDek(s, aad, kr);
  try {
    const wrappedDek = sealRaw(primaryKey(kr), dek, dekAad(aad, kr.primaryId));
    return { ciphertext: s.ciphertext, wrappedDek, kekId: kr.primaryId, encAlg: 1 };
  } finally {
    dek.fill(0);
  }
}
