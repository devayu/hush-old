import { describe, expect, test } from "bun:test";
import { type AadCtx, DecryptError, openSecret, rewrapDek, type Sealed, sealSecret } from "../src/crypto/envelope";
import { generateKeyLine, parseKeyring } from "../src/crypto/keyring";

const kr = parseKeyring(generateKeyLine("k1"));
const ctx: AadCtx = {
  orgId: "org-a",
  projectId: "proj-a",
  environmentId: "env-a",
  secretId: "sec-a",
  key: "HELLO",
  version: 1,
};

function tamper(b: Uint8Array, i: number): Uint8Array {
  const c = b.slice();
  c[i] = (c[i] ?? 0) ^ 0x01;
  return c;
}

describe("envelope encryption", () => {
  test("XChaCha20-Poly1305 seal/open round trip", () => {
    for (const v of ["world", "", "multi\nline\nvalue", "ünïcødé 🔐", "x".repeat(65536)]) {
      const s = sealSecret(v, ctx, kr);
      expect(s.kekId).toBe("k1");
      expect(s.encAlg).toBe(1);
      // nonce (24) + tag (16) + plaintext
      expect(s.ciphertext.length).toBe(24 + 16 + new TextEncoder().encode(v).length);
      expect(openSecret(s, ctx, kr)).toBe(v);
    }
  });

  test("each seal uses fresh nonces and a fresh DEK", () => {
    const a = sealSecret("same", ctx, kr);
    const b = sealSecret("same", ctx, kr);
    expect(Buffer.from(a.ciphertext).equals(Buffer.from(b.ciphertext))).toBe(false);
    expect(Buffer.from(a.wrappedDek).equals(Buffer.from(b.wrappedDek))).toBe(false);
  });

  test.each([
    ["orgId", "org-b"],
    ["projectId", "proj-b"],
    ["environmentId", "env-b"],
    ["secretId", "sec-b"],
    ["key", "OTHER"],
    ["version", 2],
  ] as const)("changing AAD field %s fails to decrypt", (field, value) => {
    const s = sealSecret("world", ctx, kr);
    expect(() => openSecret(s, { ...ctx, [field]: value }, kr)).toThrow(DecryptError);
  });

  test("ciphertext swapped between projects fails (AAD binds the row)", () => {
    const ctxB: AadCtx = { ...ctx, projectId: "proj-b", environmentId: "env-b", secretId: "sec-b" };
    const a = sealSecret("value-in-a", ctx, kr);
    const b = sealSecret("value-in-b", ctxB, kr);
    // move project A's whole row into project B
    expect(() => openSecret(a, ctxB, kr)).toThrow(DecryptError);
    // swap only the ciphertext, keep B's wrapped DEK
    const mixed: Sealed = { ...b, ciphertext: a.ciphertext };
    expect(() => openSecret(mixed, ctxB, kr)).toThrow(DecryptError);
  });

  test("wrapped_dek swapped between rows fails", () => {
    const a = sealSecret("one", ctx, kr);
    const b = sealSecret("two", ctx, kr);
    expect(() => openSecret({ ...a, wrappedDek: b.wrappedDek }, ctx, kr)).toThrow(DecryptError);
  });

  test("wrong KEK fails", () => {
    const s = sealSecret("world", ctx, kr);
    const other = parseKeyring(generateKeyLine("k1"));
    expect(() => openSecret(s, ctx, other)).toThrow(DecryptError);
    // unknown kek id
    const k2 = parseKeyring(generateKeyLine("k2"));
    expect(() => openSecret(s, ctx, k2)).toThrow(DecryptError);
  });

  test("tampered ciphertext, nonce or wrapped DEK byte fails", () => {
    const s = sealSecret("world", ctx, kr);
    expect(() => openSecret({ ...s, ciphertext: tamper(s.ciphertext, 30) }, ctx, kr)).toThrow(DecryptError);
    expect(() => openSecret({ ...s, ciphertext: tamper(s.ciphertext, 0) }, ctx, kr)).toThrow(DecryptError);
    expect(() => openSecret({ ...s, wrappedDek: tamper(s.wrappedDek, 40) }, ctx, kr)).toThrow(DecryptError);
    expect(() => openSecret({ ...s, ciphertext: s.ciphertext.subarray(0, 10) }, ctx, kr)).toThrow(DecryptError);
  });

  test("DecryptError carries no detail about the failing step", () => {
    const s = sealSecret("world", ctx, kr);
    try {
      openSecret(s, { ...ctx, version: 9 }, kr);
    } catch (e) {
      expect((e as Error).message).toBe("decryption failed");
    }
  });

  test("rewrapDek moves the DEK to the new primary without touching the value", () => {
    const k1Line = generateKeyLine("k1");
    const old = parseKeyring(k1Line);
    const s = sealSecret("world", ctx, old);
    const both = parseKeyring(`${generateKeyLine("k2")}\n${k1Line}`);
    const r = rewrapDek(s, ctx, both);
    expect(r.kekId).toBe("k2");
    expect(Buffer.from(r.ciphertext).equals(Buffer.from(s.ciphertext))).toBe(true);
    expect(openSecret(r, ctx, both)).toBe("world");
  });
});

describe("parseKeyring", () => {
  const good = generateKeyLine("k1");
  test("accepts a valid file; first line is primary", () => {
    const k = parseKeyring(`${generateKeyLine("k2")}\n${good}\n`);
    expect(k.primaryId).toBe("k2");
    expect(k.keys.size).toBe(2);
  });
  test.each([
    ["empty", ""],
    ["bad id", good.replace("k1:", "K1:")],
    ["id too long", good.replace("k1:", "abcdefghijklmnopq:")],
    ["no separator", "k1"],
    ["bad base64", "k1:!!!notbase64!!!"],
    ["wrong length", `k1:${Buffer.alloc(16).toString("base64")}`],
    ["duplicate", `${good}\n${good}`],
  ])("rejects %s", (_name, text) => {
    expect(() => parseKeyring(text)).toThrow();
  });
});
