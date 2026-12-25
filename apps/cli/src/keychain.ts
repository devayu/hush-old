import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

declare const HUSH_RELEASE: boolean | undefined;

const KEYCHAIN_SERVICE = "hush-cache";
const KEYCHAIN_TIMEOUT_MS = 2_000;
/** Without the cache a command only gets slower. Without the token it fails, so wait for a busy computer. */
const TOKEN_TIMEOUT_MS = 10_000;
export const NO_KEYCHAIN_BACKOFF_MS = 3_600_000; // 1 hour
export const NO_KEYCHAIN_NOTICE = "hush: no OS keychain available; cache and offline use disabled\n";

export class KeychainUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KeychainUnavailableError";
  }
}

export type KeychainBackend = {
  get(account: string): Promise<string | null>;
  set(account: string, value: string): Promise<void>;
  del(account: string): Promise<void>;
};

export function sha256hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

/** Account `cache-key:<sha256hex(configDir).slice(0, 16)>`. */
function keychainAccount(cfgDir: string): string {
  return `cache-key:${sha256hex(cfgDir).slice(0, 16)}`;
}

export function noKeychainPath(cfgDir: string): string {
  return join(cfgDir, "cache", ".nokeychain");
}

type ExecResult = { exitCode: number; stdout: string; stderr: string; timedOut: boolean };

async function execTool(
  cmd: readonly string[],
  opts: { stdin?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<ExecResult> {
  const [bin = "", ...args] = cmd;
  return await new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { stdio: ["pipe", "pipe", "pipe"], env: opts.env ?? process.env });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill("SIGKILL");
    }, opts.timeoutMs ?? KEYCHAIN_TIMEOUT_MS);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    proc.stdout.on("data", (b: Buffer) => out.push(b));
    proc.stderr.on("data", (b: Buffer) => err.push(b));
    // A tool that exits before reading its input is reported by its exit code.
    proc.stdin.on("error", () => {});
    proc.on("error", (e) => {
      clearTimeout(timer);
      reject(new KeychainUnavailableError(`failed to launch ${bin}: ${e.message}`));
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        exitCode: code ?? -1,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
        timedOut,
      });
    });
    proc.stdin.end(opts.stdin);
  });
}

/** macOS backend using `/usr/bin/security` (key written via stdin to `-i`, never argv). */
export function macosBackend(
  env: NodeJS.ProcessEnv,
  bin = "/usr/bin/security",
  timeoutMs = KEYCHAIN_TIMEOUT_MS,
): KeychainBackend {
  const opts = { env, timeoutMs };
  return {
    async get(account) {
      const res = await execTool([bin, "find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", account, "-w"], opts);
      if (res.timedOut) throw new KeychainUnavailableError("macOS keychain timed out");
      if (res.exitCode === 0) return res.stdout.trim();
      if (res.exitCode === 44) return null; // errSecItemNotFound
      throw new KeychainUnavailableError(`macOS security exited ${res.exitCode}`);
    },
    async set(account, value) {
      // Without a default keychain, as when HOME points at a sandbox, a write makes macOS show a
      // "Keychain Not Found" dialog whose main button resets the person's keychains. Never get that far.
      const found = await execTool([bin, "default-keychain"], opts);
      const path = found.stdout.trim().replace(/^"|"$/g, "");
      if (found.timedOut || found.exitCode !== 0 || !path || !existsSync(path)) {
        throw new KeychainUnavailableError("no default macOS keychain");
      }
      // -T /usr/bin/security trusts the tool that reads it back, so non-interactive
      // runs do not raise ("security wants to access ...") ACL prompts. -U rewrites the
      // password and the ACL together, which is why -T must be repeated on every write.
      const line = `add-generic-password -U -T ${bin} -s ${KEYCHAIN_SERVICE} -a ${account} -w ${value}\n`;
      const res = await execTool([bin, "-i"], { stdin: line, ...opts });
      if (res.timedOut) throw new KeychainUnavailableError("macOS keychain write timed out");
      if (res.exitCode !== 0) throw new KeychainUnavailableError(`macOS security write exited ${res.exitCode}`);
    },
    async del(account) {
      await execTool([bin, "delete-generic-password", "-s", KEYCHAIN_SERVICE, "-a", account], opts).catch(() => {});
    },
  };
}

/** Linux backend using `secret-tool` (libsecret over D-Bus). */
function linuxBackend(env: NodeJS.ProcessEnv, timeoutMs = KEYCHAIN_TIMEOUT_MS): KeychainBackend {
  const opts = { env, timeoutMs };
  const ensureDbus = () => {
    if (!env.DBUS_SESSION_BUS_ADDRESS) {
      throw new KeychainUnavailableError("DBUS_SESSION_BUS_ADDRESS is unset");
    }
  };
  return {
    async get(account) {
      ensureDbus();
      const res = await execTool(["secret-tool", "lookup", "service", KEYCHAIN_SERVICE, "account", account], opts);
      if (res.timedOut) throw new KeychainUnavailableError("secret-tool timed out");
      if (res.exitCode === 0) {
        const val = res.stdout.trim();
        return val.length > 0 ? val : null;
      }
      if (res.exitCode === 1 && res.stderr.trim() === "") return null;
      throw new KeychainUnavailableError(`secret-tool exited ${res.exitCode}`);
    },
    async set(account, value) {
      ensureDbus();
      const res = await execTool(
        ["secret-tool", "store", "--label", "hush", "service", KEYCHAIN_SERVICE, "account", account],
        { stdin: value, ...opts },
      );
      if (res.timedOut) throw new KeychainUnavailableError("secret-tool store timed out");
      if (res.exitCode !== 0) throw new KeychainUnavailableError(`secret-tool store exited ${res.exitCode}`);
    },
    async del(account) {
      if (!env.DBUS_SESSION_BUS_ADDRESS) return;
      await execTool(["secret-tool", "clear", "service", KEYCHAIN_SERVICE, "account", account], opts).catch(() => {});
    },
  };
}

/** Windows backend using DPAPI CurrentUser via PowerShell over stdin/stdout. */
function windowsBackend(cfgDir: string, env: NodeJS.ProcessEnv): KeychainBackend {
  const keyFile = join(cfgDir, "cache.key");
  const ps = ["powershell", "-NoProfile", "-NonInteractive", "-Command"];
  return {
    async get(_account) {
      if (!existsSync(keyFile)) return null;
      const sealed = readFileSync(keyFile, "utf8").trim();
      if (!sealed) return null;
      const script =
        "Add-Type -AssemblyName System.Security; " +
        "$in = [Console]::In.ReadToEnd().Trim(); " +
        "$bytes = [Convert]::FromBase64String($in); " +
        "$plain = [Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser); " +
        "[Console]::Out.Write([Convert]::ToBase64String($plain))";
      const res = await execTool([...ps, script], { stdin: sealed, env });
      if (res.timedOut || res.exitCode !== 0) throw new KeychainUnavailableError("DPAPI unprotect failed");
      return res.stdout.trim() || null;
    },
    async set(_account, value) {
      const script =
        "Add-Type -AssemblyName System.Security; " +
        "$in = [Console]::In.ReadToEnd().Trim(); " +
        "$bytes = [Convert]::FromBase64String($in); " +
        "$sealed = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser); " +
        "[Console]::Out.Write([Convert]::ToBase64String($sealed))";
      const res = await execTool([...ps, script], { stdin: value, env });
      if (res.timedOut || res.exitCode !== 0) throw new KeychainUnavailableError("DPAPI protect failed");
      mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 });
      writeFileSync(keyFile, `${res.stdout.trim()}\n`, { mode: 0o600 });
    },
    async del(_account) {
      try {
        unlinkSync(keyFile);
      } catch {
        // ignore
      }
    },
  };
}

/** Test-only file-backed keychain (stripped from release binaries via `--define HUSH_RELEASE=true`). */
function testFileBackend(filePath: string): KeychainBackend {
  const readMap = (): Record<string, string> => {
    if (!existsSync(filePath)) return {};
    try {
      const raw = readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error("invalid keychain file");
      }
      return parsed as Record<string, string>;
    } catch (e) {
      throw new KeychainUnavailableError(`test keychain read failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const writeMap = (map: Record<string, string>): void => {
    try {
      const parent = dirname(filePath);
      if (!existsSync(parent)) throw new Error("parent directory does not exist");
      const tmp = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(map, null, 2)}\n`, { mode: 0o600 });
      chmodSync(tmp, 0o600);
      renameSync(tmp, filePath);
    } catch (e) {
      throw new KeychainUnavailableError(`test keychain write failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  return {
    async get(account) {
      const map = readMap();
      return typeof map[account] === "string" ? map[account] : null;
    },
    async set(account, value) {
      const map = readMap();
      map[account] = value;
      writeMap(map);
    },
    async del(account) {
      try {
        const map = readMap();
        if (account in map) {
          delete map[account];
          writeMap(map);
        }
      } catch {
        // ignore
      }
    },
  };
}

function resolveBackend(cfgDir: string, env: NodeJS.ProcessEnv): KeychainBackend | "test-disabled" {
  if (typeof HUSH_RELEASE === "undefined" && env.NODE_ENV === "test") {
    const testFile = env.HUSH_TEST_KEYCHAIN_FILE;
    if (testFile && testFile.length > 0) return testFileBackend(testFile);
    return "test-disabled";
  }
  if (process.platform === "darwin") return macosBackend(env);
  if (process.platform === "linux") return linuxBackend(env);
  if (process.platform === "win32") return windowsBackend(cfgDir, env);
  return {
    async get() {
      throw new KeychainUnavailableError(`unsupported platform ${process.platform}`);
    },
    async set() {
      throw new KeychainUnavailableError(`unsupported platform ${process.platform}`);
    },
    async del() {},
  };
}

/**
 * Where the token of a signed-in computer is kept, or null when this system has no place for it. A token in the
 * keychain is not in the files that backups, sync folders and malware collect. It does not stop a program that runs
 * as this user and asks the keychain itself.
 */
export function tokenKeychain(env: NodeJS.ProcessEnv = process.env): KeychainBackend | null {
  if (typeof HUSH_RELEASE === "undefined" && env.NODE_ENV === "test") {
    return env.HUSH_TEST_KEYCHAIN_FILE ? testFileBackend(env.HUSH_TEST_KEYCHAIN_FILE) : null;
  }
  if (process.platform === "darwin") return macosBackend(env, undefined, TOKEN_TIMEOUT_MS);
  if (process.platform === "linux") return linuxBackend(env, TOKEN_TIMEOUT_MS);
  return null;
}

export function tokenAccount(cfgDir: string, apiUrl: string): string {
  return `token:${sha256hex(cfgDir).slice(0, 16)}:${sha256hex(apiUrl).slice(0, 16)}`;
}

function decodeKey32(b64: string): Uint8Array | null {
  try {
    const clean = b64.trim();
    if (!clean) return null;
    const buf = Buffer.from(clean, "base64");
    if (buf.length !== 32) return null;
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  } catch {
    return null;
  }
}

function touchNoKeychain(cfgDir: string, now: number): void {
  try {
    const dir = join(cfgDir, "cache");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    const p = noKeychainPath(cfgDir);
    if (!existsSync(p)) {
      writeFileSync(p, "", { mode: 0o600 });
      chmodSync(p, 0o600);
    }
    const t = new Date(now);
    utimesSync(p, t, t);
  } catch {
    // never crash on cache bookkeeping
  }
}

export type KeychainOpts = {
  env?: NodeJS.ProcessEnv;
  backend?: KeychainBackend;
  now?: number;
  stderr?: (s: string) => void;
};

/**
 * Fetches or generates the 32-byte cache key stored in the OS keychain.
 * After storing a newly generated key, reads it back so concurrent first runs
 * converge on one key. Returns `null` (disabling cache, never falling back to
 * plaintext) if the keychain is unavailable or in the 1 h `.nokeychain` back-off.
 */
export async function getOrCreateCacheKey(cfgDir: string, opts: KeychainOpts = {}): Promise<Uint8Array | null> {
  const env = opts.env ?? process.env;
  const now = opts.now ?? Date.now();
  const writeErr = opts.stderr ?? ((s: string) => process.stderr.write(s));

  const backend = opts.backend ?? resolveBackend(cfgDir, env);
  if (backend === "test-disabled") return null;

  const marker = noKeychainPath(cfgDir);
  if (existsSync(marker)) {
    try {
      const mtime = statSync(marker).mtimeMs;
      if (now - mtime < NO_KEYCHAIN_BACKOFF_MS) return null;
    } catch {
      // fall through to probe
    }
  }

  const acct = keychainAccount(cfgDir);
  try {
    const existing = await backend.get(acct);
    let key = existing ? decodeKey32(existing) : null;
    if (!key) {
      const fresh = randomBytes(32).toString("base64");
      await backend.set(acct, fresh);
      const readBack = await backend.get(acct);
      key = readBack ? decodeKey32(readBack) : null;
      if (!key) throw new KeychainUnavailableError("keychain did not return stored key");
    }
    if (existsSync(marker)) {
      try {
        unlinkSync(marker);
      } catch {
        // ignore
      }
    }
    return key;
  } catch {
    touchNoKeychain(cfgDir, now);
    writeErr(NO_KEYCHAIN_NOTICE);
    return null;
  }
}

export async function deleteCacheKey(
  cfgDir: string,
  opts: { env?: NodeJS.ProcessEnv; backend?: KeychainBackend } = {},
): Promise<void> {
  const env = opts.env ?? process.env;
  const backend = opts.backend ?? resolveBackend(cfgDir, env);
  if (backend === "test-disabled") return;
  try {
    await backend.del(keychainAccount(cfgDir));
  } catch {
    // best-effort deletion
  }
}
