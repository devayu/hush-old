import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CACHE_MAGIC,
  type CacheIdentity,
  type CachePayload,
  clearCache,
  entryCachePath,
  entryLockPath,
  invalidateTokenById,
  LOCK_STALE_MS,
  openCacheEntry,
  readCacheEntry,
  sealCacheEntry,
  tokenCacheDir,
  writeCacheEntry,
} from "../src/cache";
import {
  getOrCreateCacheKey,
  type KeychainBackend,
  KeychainUnavailableError,
  macosBackend,
  NO_KEYCHAIN_BACKOFF_MS,
  NO_KEYCHAIN_NOTICE,
  noKeychainPath,
} from "../src/keychain";

function makeMemKeychain(): {
  backend: KeychainBackend;
  store: Map<string, string>;
  getCalls: number;
  setCalls: number;
} {
  const store = new Map<string, string>();
  const obj = {
    store,
    getCalls: 0,
    setCalls: 0,
    backend: {
      async get(account: string) {
        obj.getCalls++;
        return store.get(account) ?? null;
      },
      async set(account: string, value: string) {
        obj.setCalls++;
        store.set(account, value);
      },
      async del(account: string) {
        store.delete(account);
      },
    } satisfies KeychainBackend,
  };
  return obj;
}

describe("D6 encrypted cache unit tests", () => {
  let rootDir = "";

  beforeAll(() => {
    rootDir = mkdtempSync(join(tmpdir(), "hush-cache-unit-"));
  });

  afterAll(() => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  function freshCfg(): string {
    return mkdtempSync(join(rootDir, "cfg-"));
  }

  const baseId: CacheIdentity = {
    apiUrl: "https://api.example.com",
    token: "hush_test_token_1",
    org: "acme",
    project: "web",
    env: "dev",
  };

  function makePayload(id: CacheIdentity = baseId): CachePayload {
    return {
      v: 1,
      apiUrl: id.apiUrl,
      org: id.org,
      project: id.project,
      env: id.env,
      etag: 'W/"env-1:3"',
      fetchedAt: 1_700_000_000_000,
      validatedAt: 1_700_000_000_000,
      secrets: { DATABASE_URL: "postgres://super-secret-password@db/app", API_KEY: "sk-live-99999999" },
    };
  }

  test("seal/open round trip, 0600 file mode, and zero plaintext secret on disk", async () => {
    const cfg = freshCfg();
    const kc = makeMemKeychain();
    const key = await getOrCreateCacheKey(cfg, { backend: kc.backend });
    expect(key).not.toBeNull();
    if (!key) return;

    const payload = makePayload();
    const written = writeCacheEntry(cfg, baseId, payload, key, { tokenId: "tok-123" });
    expect(written).toBe(true);

    const p = entryCachePath(cfg, baseId);
    expect(existsSync(p)).toBe(true);
    expect(statSync(p).mode & 0o777).toBe(0o600);
    expect(statSync(tokenCacheDir(cfg, baseId.token)).mode & 0o777).toBe(0o700);

    // Ciphertext must contain no plaintext secret values
    const raw = readFileSync(p);
    expect(raw.subarray(0, 4)).toEqual(Buffer.from(CACHE_MAGIC));
    expect(raw.toString("latin1")).not.toContain("super-secret-password");
    expect(raw.toString("latin1")).not.toContain("sk-live-99999999");

    const opened = readCacheEntry(cfg, baseId, key);
    expect(opened).toEqual(payload);
  });

  test("file moved to another entry or token directory fails AEAD, is treated as miss and deleted", async () => {
    const cfg = freshCfg();
    const kc = makeMemKeychain();
    const key = (await getOrCreateCacheKey(cfg, { backend: kc.backend })) as Uint8Array;

    const payload = makePayload(baseId);
    writeCacheEntry(cfg, baseId, payload, key);
    const bytes = readFileSync(entryCachePath(cfg, baseId));

    // Move to another entry (different env) under same token
    const otherEnvId: CacheIdentity = { ...baseId, env: "staging" };
    const otherEnvPath = entryCachePath(cfg, otherEnvId);
    writeFileSync(otherEnvPath, bytes, { mode: 0o600 });
    expect(readCacheEntry(cfg, otherEnvId, key)).toBeNull();
    expect(existsSync(otherEnvPath)).toBe(false);

    // Move to another token directory
    const otherTokenId: CacheIdentity = { ...baseId, token: "hush_other_token_2" };
    writeCacheEntry(cfg, otherTokenId, makePayload(otherTokenId), key); // ensure dir exists
    const otherTokenPath = entryCachePath(cfg, otherTokenId);
    writeFileSync(otherTokenPath, bytes, { mode: 0o600 });
    expect(readCacheEntry(cfg, otherTokenId, key)).toBeNull();
    expect(existsSync(otherTokenPath)).toBe(false);
  });

  test("truncated, bad-magic, garbage, and v:2 files are deleted, treated as miss, and never throw", async () => {
    const cfg = freshCfg();
    const kc = makeMemKeychain();
    const key = (await getOrCreateCacheKey(cfg, { backend: kc.backend })) as Uint8Array;
    writeCacheEntry(cfg, baseId, makePayload(), key);
    const p = entryCachePath(cfg, baseId);

    // Truncated
    writeFileSync(p, Buffer.from("HSC1short"), { mode: 0o600 });
    expect(readCacheEntry(cfg, baseId, key)).toBeNull();
    expect(existsSync(p)).toBe(false);

    // Bad magic
    const valid = sealCacheEntry(makePayload(), baseId, key);
    const badMagic = new Uint8Array(valid);
    badMagic[0] = 0x58; // 'X'
    writeFileSync(p, badMagic, { mode: 0o600 });
    expect(readCacheEntry(cfg, baseId, key)).toBeNull();
    expect(existsSync(p)).toBe(false);

    // Random garbage
    writeFileSync(p, crypto.getRandomValues(new Uint8Array(128)), { mode: 0o600 });
    expect(readCacheEntry(cfg, baseId, key)).toBeNull();
    expect(existsSync(p)).toBe(false);

    // Valid AEAD ciphertext with v: 2
    const badVersionPayload = { ...makePayload(), v: 2 } as unknown as CachePayload;
    const sealedV2 = sealCacheEntry(badVersionPayload, baseId, key);
    expect(openCacheEntry(sealedV2, baseId, key)).toBeNull();
    writeFileSync(p, sealedV2, { mode: 0o600 });
    expect(readCacheEntry(cfg, baseId, key)).toBeNull();
    expect(existsSync(p)).toBe(false);
  });

  test("looser file mode (0644) is deleted and treated as miss", async () => {
    const cfg = freshCfg();
    const kc = makeMemKeychain();
    const key = (await getOrCreateCacheKey(cfg, { backend: kc.backend })) as Uint8Array;
    writeCacheEntry(cfg, baseId, makePayload(), key);
    const p = entryCachePath(cfg, baseId);

    chmodSync(p, 0o644);
    expect(readCacheEntry(cfg, baseId, key)).toBeNull();
    expect(existsSync(p)).toBe(false);
  });

  test("fresh write lock skips write; stale lock (> 30 s) is removed and write succeeds", async () => {
    const cfg = freshCfg();
    const kc = makeMemKeychain();
    const key = (await getOrCreateCacheKey(cfg, { backend: kc.backend })) as Uint8Array;
    const initial = makePayload();
    writeCacheEntry(cfg, baseId, initial, key);

    const lock = entryLockPath(cfg, baseId);
    const now = Date.now();
    writeFileSync(lock, "", { mode: 0o600 });
    utimesSync(lock, new Date(now - 5_000), new Date(now - 5_000));

    // Fresh lock -> write skipped, old entry untouched
    const updated: CachePayload = { ...initial, etag: 'W/"env-1:4"' };
    expect(writeCacheEntry(cfg, baseId, updated, key, { now })).toBe(false);
    expect(readCacheEntry(cfg, baseId, key)?.etag).toBe('W/"env-1:3"');

    // Stale lock (> 30 s) -> lock removed and write succeeds
    const staleTime = new Date(now - LOCK_STALE_MS - 5_000);
    utimesSync(lock, staleTime, staleTime);
    expect(writeCacheEntry(cfg, baseId, updated, key, { now })).toBe(true);
    expect(readCacheEntry(cfg, baseId, key)?.etag).toBe('W/"env-1:4"');
    expect(existsSync(lock)).toBe(false);
  });

  test("keychain failure disables cache, writes no entry, prints notice, and honours 1h .nokeychain back-off", async () => {
    const cfg = freshCfg();
    let probeCalls = 0;
    const failingBackend: KeychainBackend = {
      async get() {
        probeCalls++;
        throw new KeychainUnavailableError("locked");
      },
      async set() {
        throw new KeychainUnavailableError("locked");
      },
      async del() {},
    };

    const notices: string[] = [];
    const t0 = 1_700_000_000_000;

    // First failed probe -> notice printed, .nokeychain created
    const k1 = await getOrCreateCacheKey(cfg, { backend: failingBackend, now: t0, stderr: (s) => notices.push(s) });
    expect(k1).toBeNull();
    expect(probeCalls).toBe(1);
    expect(notices).toEqual([NO_KEYCHAIN_NOTICE]);
    expect(existsSync(noKeychainPath(cfg))).toBe(true);
    expect(existsSync(entryCachePath(cfg, baseId))).toBe(false);

    // Within 1 h -> NOT probed again, notice NOT re-printed
    const k2 = await getOrCreateCacheKey(cfg, {
      backend: failingBackend,
      now: t0 + NO_KEYCHAIN_BACKOFF_MS - 1_000,
      stderr: (s) => notices.push(s),
    });
    expect(k2).toBeNull();
    expect(probeCalls).toBe(1);
    expect(notices.length).toBe(1);

    // After 1 h -> re-probed, notice printed again
    const k3 = await getOrCreateCacheKey(cfg, {
      backend: failingBackend,
      now: t0 + NO_KEYCHAIN_BACKOFF_MS + 1_000,
      stderr: (s) => notices.push(s),
    });
    expect(k3).toBeNull();
    expect(probeCalls).toBe(2);
    expect(notices.length).toBe(2);
  });

  test("racing first run converges on the read-back key; invalidateTokenById and clearCache clean up", async () => {
    const cfg = freshCfg();
    const winnerKey = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
    let setSeen = false;
    const racingBackend: KeychainBackend = {
      async get() {
        return setSeen ? winnerKey : null;
      },
      async set() {
        setSeen = true; // simulates another process winning the store
      },
      async del() {
        setSeen = false;
      },
    };

    const key = (await getOrCreateCacheKey(cfg, { backend: racingBackend })) as Uint8Array;
    expect(Buffer.from(key).toString("base64")).toBe(winnerKey);

    writeCacheEntry(cfg, baseId, makePayload(), key, { tokenId: "tok-revoke-me" });
    expect(existsSync(tokenCacheDir(cfg, baseId.token))).toBe(true);

    invalidateTokenById(cfg, "tok-revoke-me");
    expect(existsSync(tokenCacheDir(cfg, baseId.token))).toBe(false);

    writeCacheEntry(cfg, baseId, makePayload(), key, { tokenId: "tok-clear" });
    await clearCache(cfg, { backend: racingBackend });
    expect(existsSync(join(cfg, "cache"))).toBe(false);
    expect(setSeen).toBe(false);
  });
});

describe("macOS keychain", () => {
  /** Stands in for /usr/bin/security and writes down what it was asked, so no test can open a real dialog. */
  function fakeSecurity(defaultKeychain: string | null) {
    const dir = mkdtempSync(join(tmpdir(), "hush-security-"));
    const log = join(dir, "log");
    const bin = join(dir, "security");
    const answer = defaultKeychain === null ? "exit 1" : `echo '    "${defaultKeychain}"'`;
    writeFileSync(
      bin,
      `#!/bin/sh\necho "$1" >> "${log}"\ncase "$1" in default-keychain) ${answer};; find-generic-password) exit 44;; -i) cat > /dev/null;; esac\n`,
      { mode: 0o755 },
    );
    // macOS scans a new program the first time it runs, which can take longer than hush waits for the keychain.
    Bun.spawnSync([bin, "warm-up"]);
    rmSync(log);
    return { dir, bin, calls: () => readFileSync(log, "utf8").trim().split("\n") };
  }

  test("without a default keychain nothing is written, so macOS shows no dialog", async () => {
    for (const keychain of [null, "/nowhere/login.keychain-db"]) {
      const s = fakeSecurity(keychain);
      const notices: string[] = [];
      const key = await getOrCreateCacheKey(s.dir, {
        backend: macosBackend(process.env, s.bin),
        stderr: (m) => notices.push(m),
      });
      expect(key).toBeNull();
      expect(notices).toEqual([NO_KEYCHAIN_NOTICE]);
      expect(s.calls()).toEqual(["find-generic-password", "default-keychain"]);
      rmSync(s.dir, { recursive: true, force: true });
    }
  });

  test("with a default keychain the key is written", async () => {
    const s = fakeSecurity(import.meta.path);
    await macosBackend(process.env, s.bin).set("cache-key:test", "x");
    expect(s.calls()).toEqual(["default-keychain", "-i"]);
    rmSync(s.dir, { recursive: true, force: true });
  });
});
