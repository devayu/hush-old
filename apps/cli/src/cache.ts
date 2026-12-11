import { randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  constants as fsConstants,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import type { ExportResponse } from "@quickie/shared";
import { isProdEnv } from "./config";
import { CliError, EXIT } from "./errors";
import { ensureOk, envPath, HttpFailure, request, toCliError } from "./http";
import { deleteCacheKey, getOrCreateCacheKey, type KeychainBackend, sha256hex } from "./keychain";

export const CACHE_MAGIC = new Uint8Array([0x51, 0x4b, 0x43, 0x31]); // "QKC1"
const NONCE_LEN = 24;
const TAG_LEN = 16;
export const LOCK_STALE_MS = 30_000;
export const DEFAULT_TTL_SEC = 60;
export const MAX_TTL_SEC = 3_600;
export const DEFAULT_MAX_STALE_SEC = 259_200; // 72 h
export const MAX_MAX_STALE_SEC = 604_800; // 7 d

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });

export type CacheIdentity = {
  apiUrl: string;
  token: string;
  org: string;
  project: string;
  env: string;
};

export type CachePayload = {
  v: 1;
  apiUrl: string;
  org: string;
  project: string;
  env: string;
  etag: string;
  fetchedAt: number;
  validatedAt: number;
  secrets: Record<string, string>;
};

export function cacheRoot(cfgDir: string): string {
  return join(cfgDir, "cache");
}

export function tokenFingerprint(token: string): string {
  return sha256hex(`quickie-cache|${token}`).slice(0, 32);
}

export function entryIdFor(id: Pick<CacheIdentity, "apiUrl" | "org" | "project" | "env">): string {
  return sha256hex([id.apiUrl, id.org, id.project, id.env].join("|")).slice(0, 32);
}

export function tokenCacheDir(cfgDir: string, token: string): string {
  return join(cacheRoot(cfgDir), tokenFingerprint(token));
}

export function entryCachePath(cfgDir: string, id: CacheIdentity): string {
  return join(tokenCacheDir(cfgDir, id.token), `${entryIdFor(id)}.qkc`);
}

export function entryLockPath(cfgDir: string, id: CacheIdentity): string {
  return join(tokenCacheDir(cfgDir, id.token), `${entryIdFor(id)}.lock`);
}

export function cacheAad(id: CacheIdentity): Uint8Array {
  return enc.encode(
    `quickie-cache/v1|${[id.apiUrl, tokenFingerprint(id.token), id.org, id.project, id.env].join("|")}`,
  );
}

export function sealCacheEntry(payload: CachePayload, id: CacheIdentity, key: Uint8Array): Uint8Array {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_LEN));
  const plain = enc.encode(JSON.stringify(payload));
  const ct = xchacha20poly1305(key, nonce, cacheAad(id)).encrypt(plain);
  plain.fill(0);
  const out = new Uint8Array(CACHE_MAGIC.length + NONCE_LEN + ct.length);
  out.set(CACHE_MAGIC, 0);
  out.set(nonce, CACHE_MAGIC.length);
  out.set(ct, CACHE_MAGIC.length + NONCE_LEN);
  return out;
}

function isStringRecord(v: unknown): v is Record<string, string> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  for (const val of Object.values(v)) {
    if (typeof val !== "string") return false;
  }
  return true;
}

export function openCacheEntry(blob: Uint8Array, id: CacheIdentity, key: Uint8Array): CachePayload | null {
  if (blob.length < CACHE_MAGIC.length + NONCE_LEN + TAG_LEN) return null;
  for (let i = 0; i < CACHE_MAGIC.length; i++) {
    if (blob[i] !== CACHE_MAGIC[i]) return null;
  }
  const nonce = blob.subarray(CACHE_MAGIC.length, CACHE_MAGIC.length + NONCE_LEN);
  const ct = blob.subarray(CACHE_MAGIC.length + NONCE_LEN);
  let plain: Uint8Array;
  try {
    plain = xchacha20poly1305(key, nonce, cacheAad(id)).decrypt(ct);
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(dec.decode(plain)) as Record<string, unknown>;
    if (typeof parsed !== "object" || parsed === null) return null;
    if (parsed.v !== 1) return null;
    if (
      parsed.apiUrl !== id.apiUrl ||
      parsed.org !== id.org ||
      parsed.project !== id.project ||
      parsed.env !== id.env
    ) {
      return null;
    }
    if (
      typeof parsed.etag !== "string" ||
      typeof parsed.fetchedAt !== "number" ||
      typeof parsed.validatedAt !== "number" ||
      !Number.isFinite(parsed.fetchedAt) ||
      !Number.isFinite(parsed.validatedAt) ||
      !isStringRecord(parsed.secrets)
    ) {
      return null;
    }
    return {
      v: 1,
      apiUrl: parsed.apiUrl,
      org: parsed.org,
      project: parsed.project,
      env: parsed.env,
      etag: parsed.etag,
      fetchedAt: parsed.fetchedAt,
      validatedAt: parsed.validatedAt,
      secrets: parsed.secrets,
    };
  } catch {
    return null;
  } finally {
    plain.fill(0);
  }
}

function unlinkSafe(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // ignore ENOENT or permission error
  }
}

function ensurePrivateDir(dir: string): void {
  if (existsSync(dir)) {
    const mode = statSync(dir).mode & 0o777;
    if (mode & 0o077) chmodSync(dir, 0o700);
  } else {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  }
}

function writeAtomic0600(targetPath: string, data: Uint8Array): void {
  const tmpPath = `${targetPath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  const flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL;
  const fd = openSync(tmpPath, flags, 0o600);
  try {
    let offset = 0;
    while (offset < data.byteLength) {
      offset += writeSync(fd, data, offset, data.byteLength - offset);
    }
    fsyncSync(fd);
  } catch (e) {
    try {
      closeSync(fd);
    } catch {
      // ignore
    }
    unlinkSafe(tmpPath);
    throw e;
  }
  closeSync(fd);
  chmodSync(tmpPath, 0o600);
  renameSync(tmpPath, targetPath);
}

/**
 * Reads and verifies a cache entry from disk.
 * Never throws; any permission violation, corruption, AEAD mismatch or identity
 * mismatch deletes the file and returns `null`.
 */
export function readCacheEntry(cfgDir: string, id: CacheIdentity, key: Uint8Array): CachePayload | null {
  const path = entryCachePath(cfgDir, id);
  try {
    if (!existsSync(path)) return null;
    const st = statSync(path);
    if (!st.isFile() || (st.mode & 0o077) !== 0) {
      unlinkSafe(path);
      return null;
    }
    const dirMode = statSync(tokenCacheDir(cfgDir, id.token)).mode & 0o777;
    if ((dirMode & 0o077) !== 0) {
      unlinkSafe(path);
      return null;
    }
    const bytes = readFileSync(path);
    const payload = openCacheEntry(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), id, key);
    if (!payload) {
      unlinkSafe(path);
      return null;
    }
    return payload;
  } catch {
    unlinkSafe(path);
    return null;
  }
}

function acquireWriteLock(lockPath: string, now: number): boolean {
  const tryOpen = (): boolean => {
    try {
      const fd = openSync(lockPath, "wx", 0o600);
      closeSync(fd);
      return true;
    } catch (e) {
      const err = e as NodeJS.ErrnoException;
      if (err.code !== "EEXIST") throw e;
      return false;
    }
  };
  if (tryOpen()) return true;
  try {
    const st = statSync(lockPath);
    if (now - st.mtimeMs < LOCK_STALE_MS) return false;
    unlinkSafe(lockPath);
  } catch {
    // lock vanished between open and stat
  }
  return tryOpen();
}

/**
 * Encrypts and atomically writes a cache entry with mode 0600 (PLAN D6).
 * Returns `true` if written, `false` if skipped because another writer holds a fresh lock.
 */
export function writeCacheEntry(
  cfgDir: string,
  id: CacheIdentity,
  payload: CachePayload,
  key: Uint8Array,
  opts: { tokenId?: string; now?: number } = {},
): boolean {
  const now = opts.now ?? Date.now();
  const root = cacheRoot(cfgDir);
  const tDir = tokenCacheDir(cfgDir, id.token);
  try {
    ensurePrivateDir(cfgDir);
    ensurePrivateDir(root);
    ensurePrivateDir(tDir);
    const lockPath = entryLockPath(cfgDir, id);
    if (!acquireWriteLock(lockPath, now)) return false;
    try {
      const sealed = sealCacheEntry(payload, id, key);
      writeAtomic0600(entryCachePath(cfgDir, id), sealed);
      if (opts.tokenId) {
        const tokenIdPath = join(tDir, "token-id");
        writeFileSync(tokenIdPath, `${opts.tokenId}\n`, { mode: 0o600 });
        chmodSync(tokenIdPath, 0o600);
      }
      return true;
    } finally {
      unlinkSafe(lockPath);
    }
  } catch {
    // Never crash run on cache write failure
    return false;
  }
}

/** Deletes a single cache entry (on 404 or after set/rm/import). */
export function invalidateEntry(cfgDir: string, id: CacheIdentity): void {
  unlinkSafe(entryCachePath(cfgDir, id));
}

/** Deletes the entire `<tokenFp>/` directory (on 401/403 or logout). */
export function invalidateToken(cfgDir: string, token: string): void {
  try {
    rmSync(tokenCacheDir(cfgDir, token), { recursive: true, force: true });
  } catch {
    // ignore
  }
}

/** Deletes every `<tokenFp>/` whose `token-id` matches `tokenId` (on `token revoke ID`). */
export function invalidateTokenById(cfgDir: string, tokenId: string): void {
  const root = cacheRoot(cfgDir);
  try {
    if (!existsSync(root)) return;
    for (const name of readdirSync(root)) {
      const dir = join(root, name);
      const idFile = join(dir, "token-id");
      if (!existsSync(idFile)) continue;
      try {
        const stored = readFileSync(idFile, "utf8").trim();
        if (stored === tokenId) rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore unreadable dir
      }
    }
  } catch {
    // ignore
  }
}

/** Deletes `<configDir>/cache/` and removes the keychain item (`quickie cache clear`). */
export async function clearCache(
  cfgDir: string,
  opts: { env?: NodeJS.ProcessEnv; backend?: KeychainBackend } = {},
): Promise<void> {
  try {
    rmSync(cacheRoot(cfgDir), { recursive: true, force: true });
  } catch {
    // ignore
  }
  await deleteCacheKey(cfgDir, opts);
}

function parseClampedSeconds(raw: string | undefined, fallback: number, max: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(max, Math.floor(n)));
}

function isTruthyFlag(v: string | undefined): boolean {
  return v === "1" || v === "true";
}

export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) return `${totalMin}m`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins === 0 ? `${hours}h` : `${hours}h${mins}m`;
}

export type FetchExportParams = {
  cfgDir: string;
  id: CacheIdentity;
  tokenId?: string;
  noCache?: boolean;
  refresh?: boolean;
  noStale?: boolean;
  envVars?: NodeJS.ProcessEnv;
  now?: number;
  backend?: KeychainBackend;
  stderr?: (s: string) => void;
};

function prodUnreachableError(reason: string, id: CacheIdentity): CliError {
  return new CliError(
    `API unreachable (${reason}); refusing to run ${id.org}/${id.project}/${id.env} without a live check (prod never uses cached secrets)`,
    EXIT.prodUnreachable,
  );
}

function isNetworkOr5xx(e: unknown): e is HttpFailure {
  return e instanceof HttpFailure && (e.code === "api_unreachable" || e.status >= 500);
}

/**
 * Implements the D6 `run` fetch + encrypted cache algorithm:
 * 1. Cache disabled -> plain GET without If-None-Match; nothing read or written.
 * 2. Fresh entry within TTL (non-prod, no --refresh) -> zero HTTP requests.
 * 3. Conditional GET with If-None-Match; 304 refreshes validatedAt, 200 replaces entry.
 * 4. 401/403 -> delete `<tokenFp>/`, exit 3. 404 -> delete entry, exit 1.
 * 5. Network/5xx -> prod exits 5; non-prod uses stale entry within maxStale with loud warning unless --refresh/--no-stale, else exit 4.
 */
export async function fetchExportWithCache(params: FetchExportParams): Promise<ExportResponse> {
  const envVars = params.envVars ?? process.env;
  const now = params.now ?? Date.now();
  const writeErr = params.stderr ?? ((s: string) => process.stderr.write(s));
  const { cfgDir, id } = params;
  const prod = isProdEnv(id.env);
  const noCache = Boolean(params.noCache) || isTruthyFlag(envVars.QUICKIE_NO_CACHE);
  const refresh = Boolean(params.refresh);
  const noStale = Boolean(params.noStale) || isTruthyFlag(envVars.QUICKIE_NO_STALE);

  const ttlSec = prod ? 0 : parseClampedSeconds(envVars.QUICKIE_CACHE_TTL, DEFAULT_TTL_SEC, MAX_TTL_SEC);
  const maxStaleSec = prod
    ? 0
    : parseClampedSeconds(envVars.QUICKIE_CACHE_MAX_STALE, DEFAULT_MAX_STALE_SEC, MAX_MAX_STALE_SEC);
  const ttlMs = ttlSec * 1000;
  const maxStaleMs = maxStaleSec * 1000;

  const path = envPath(id.org, id.project, id.env, "/export");

  // Step 1: cache explicitly disabled
  if (noCache) {
    try {
      const res = await ensureOk(await request(id.apiUrl, id.token, path));
      return (await res.json()) as ExportResponse;
    } catch (e) {
      if (isNetworkOr5xx(e) && prod) throw prodUnreachableError(e.message, id);
      throw toCliError(e);
    }
  }

  // Obtain OS keychain key; if unavailable, cache is disabled (no files read or written)
  const cacheKey = await getOrCreateCacheKey(cfgDir, {
    env: envVars,
    backend: params.backend,
    now,
    stderr: writeErr,
  });
  if (!cacheKey) {
    try {
      const res = await ensureOk(await request(id.apiUrl, id.token, path));
      return (await res.json()) as ExportResponse;
    } catch (e) {
      if (isNetworkOr5xx(e) && prod) throw prodUnreachableError(e.message, id);
      throw toCliError(e);
    }
  }

  const entry = readCacheEntry(cfgDir, id, cacheKey);

  // Step 2: fresh entry within TTL (non-prod only, no --refresh)
  if (entry && !prod && !refresh && ttlMs > 0 && now - entry.validatedAt < ttlMs) {
    return entry.secrets;
  }

  // Step 3: conditional GET (3 s timeout when a usable stale fallback exists, else 10 s)
  const canUseStale = Boolean(
    entry && !prod && !refresh && !noStale && maxStaleMs > 0 && now - entry.validatedAt < maxStaleMs,
  );
  const timeoutMs = canUseStale ? 3_000 : 10_000;
  const headers: Record<string, string> = {};
  if (entry?.etag) headers["if-none-match"] = entry.etag;

  try {
    const res = await ensureOk(await request(id.apiUrl, id.token, path, { headers, timeoutMs }));
    if (res.status === 304 && entry) {
      const updated: CachePayload = {
        ...entry,
        etag: res.headers.get("etag") ?? entry.etag,
        validatedAt: now,
      };
      writeCacheEntry(cfgDir, id, updated, cacheKey, { tokenId: params.tokenId, now });
      return entry.secrets;
    }
    const secrets = (await res.json()) as ExportResponse;
    const payload: CachePayload = {
      v: 1,
      apiUrl: id.apiUrl,
      org: id.org,
      project: id.project,
      env: id.env,
      etag: res.headers.get("etag") ?? "",
      fetchedAt: now,
      validatedAt: now,
      secrets,
    };
    writeCacheEntry(cfgDir, id, payload, cacheKey, { tokenId: params.tokenId, now });
    return secrets;
  } catch (e) {
    // Step 4: 401/403 delete token cache dir; 404 delete entry
    if (e instanceof HttpFailure && (e.status === 401 || e.status === 403)) {
      invalidateToken(cfgDir, id.token);
      throw toCliError(e);
    }
    if (e instanceof HttpFailure && e.status === 404) {
      invalidateEntry(cfgDir, id);
      throw toCliError(e);
    }
    // Step 5: network error, timeout, or 5xx
    if (isNetworkOr5xx(e)) {
      if (prod) throw prodUnreachableError(e.message, id);
      if (canUseStale && entry) {
        const age = formatDuration(now - entry.validatedAt);
        const limit = formatDuration(maxStaleMs);
        writeErr(
          `quickie: WARNING API unreachable (${e.message}); using cached secrets for ${id.org}/${id.project}/${id.env} last verified ${age} ago (limit ${limit}). Pass --no-stale to fail instead.\n`,
        );
        return entry.secrets;
      }
      throw toCliError(e);
    }
    throw toCliError(e);
  }
}
