import {
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  type KeyObject,
} from "node:crypto";
import { DecryptError, openRaw, sealRaw } from "./envelope";

/**
 * A second way into every environment key, for the day the key service is gone.
 * The server has only the public half: it can lock with it and never open.
 */
const PUBLIC = "hush-recovery-public-";
const PRIVATE = "hush-recovery-private-";
const INFO = new TextEncoder().encode("hush/v1/recovery");

export class RecoveryKeyError extends Error {
  override name = "RecoveryKeyError";
}

const raw = (key: KeyObject) => Buffer.from(key.export({ format: "jwk" }).x as string, "base64url");

function publicFrom(bytes: Uint8Array): KeyObject {
  const x = Buffer.from(bytes).toString("base64url");
  return createPublicKey({ key: { kty: "OKP", crv: "X25519", x }, format: "jwk" });
}

function parse(prefix: string, text: string): Buffer {
  const bytes = text.startsWith(prefix) ? Buffer.from(text.slice(prefix.length), "base64url") : null;
  if (bytes?.length !== (prefix === PUBLIC ? 32 : 64))
    throw new RecoveryKeyError(`not a recovery key: it must start with ${prefix}`);
  return bytes;
}

export function generateRecoveryKey(): { publicKey: string; privateKey: string } {
  const pair = generateKeyPairSync("x25519");
  const jwk = pair.privateKey.export({ format: "jwk" });
  const pub = raw(pair.publicKey);
  // Both halves, so the private key can rebuild itself without anything else.
  const priv = Buffer.concat([Buffer.from(jwk.d as string, "base64url"), pub]);
  return { publicKey: PUBLIC + pub.toString("base64url"), privateKey: PRIVATE + priv.toString("base64url") };
}

/** Throws `RecoveryKeyError` unless `text` is a public recovery key. */
export function checkRecoveryKey(text: string): string {
  parse(PUBLIC, text);
  return text;
}

function sharedKey(privateKey: KeyObject, publicKey: KeyObject, ephemeral: Uint8Array, recipient: Uint8Array) {
  const secret = diffieHellman({ privateKey, publicKey });
  return new Uint8Array(hkdfSync("sha256", secret, Buffer.concat([ephemeral, recipient]), INFO, 32));
}

export function sealForRecovery(publicKey: string, plaintext: Uint8Array, aad: Uint8Array): Uint8Array {
  const recipient = parse(PUBLIC, publicKey);
  const pair = generateKeyPairSync("x25519");
  const ephemeral = raw(pair.publicKey);
  const key = sharedKey(pair.privateKey, publicFrom(recipient), ephemeral, recipient);
  return new Uint8Array(Buffer.concat([ephemeral, sealRaw(key, plaintext, aad)]));
}

export function openWithRecovery(privateKey: string, blob: Uint8Array, aad: Uint8Array): Uint8Array {
  const bytes = parse(PRIVATE, privateKey);
  if (blob.length < 32) throw new DecryptError();
  const ephemeral = blob.subarray(0, 32);
  const own = bytes.subarray(32);
  const d = bytes.subarray(0, 32).toString("base64url");
  const key = createPrivateKey({
    key: { kty: "OKP", crv: "X25519", d, x: own.toString("base64url") },
    format: "jwk",
  });
  return openRaw(sharedKey(key, publicFrom(ephemeral), ephemeral, own), blob.subarray(32), aad);
}
