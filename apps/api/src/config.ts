import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import pkg from "../package.json" with { type: "json" };
import { type Keyring, parseKeyring } from "./crypto/keyring";

export type LogLevel = "debug" | "info" | "warn" | "error";

export type Config = {
  port: number;
  dbPath: string;
  uiOrigin: string;
  signupMode: "first-user" | "open" | "closed";
  masterKeys: Keyring;
  proxySecret: string;
  betterAuthSecret: string;
  logLevel: LogLevel;
  version: string;
  /** Header in which a trusted edge puts the caller's IP. Only read from the edge's own address range. */
  edgeIpHeader?: string;
};

export class ConfigError extends Error {
  override name = "ConfigError";
}

type Env = Record<string, string | undefined>;

/** `$CREDENTIALS_DIRECTORY/<credName>` > file at `${envName}_FILE` > `${envName}` (dev only). */
export function readSecret(env: Env, envName: string, credName: string): string {
  const credDir = env.CREDENTIALS_DIRECTORY;
  if (credDir) {
    const p = join(credDir, credName);
    if (existsSync(p)) return readFileSync(p, "utf8").trim();
  }
  const file = env[`${envName}_FILE`];
  if (file) return readFileSync(file, "utf8").trim();
  const direct = env[envName];
  if (direct) return direct.trim();
  throw new ConfigError(`missing secret ${envName} (credential ${credName})`);
}

export function loadConfig(env: Env = process.env): Config {
  const production = env.NODE_ENV === "production";
  const signup = env.HUSH_SIGNUP ?? (production ? "closed" : "first-user");
  if (production) {
    if (!env.HUSH_DB_PATH || !isAbsolute(env.HUSH_DB_PATH))
      throw new ConfigError("production requires an absolute HUSH_DB_PATH");
    if (!env.HUSH_UI_ORIGIN?.startsWith("https://") || new URL(env.HUSH_UI_ORIGIN).origin !== env.HUSH_UI_ORIGIN)
      throw new ConfigError("production requires an HTTPS HUSH_UI_ORIGIN");
    if (env.HUSH_MASTER_KEYS) throw new ConfigError("production requires a master key file");
    if (signup !== "closed") throw new ConfigError("production requires closed signup");
  }
  if (signup !== "first-user" && signup !== "open" && signup !== "closed") {
    throw new ConfigError("HUSH_SIGNUP must be first-user, closed or open");
  }
  const level = env.HUSH_LOG_LEVEL ?? "info";
  if (!["debug", "info", "warn", "error"].includes(level)) {
    throw new ConfigError("HUSH_LOG_LEVEL must be debug, info, warn or error");
  }
  const port = Number(env.PORT ?? 8787);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new ConfigError("PORT is invalid");

  return {
    port,
    dbPath: env.HUSH_DB_PATH ?? "./data/hush.db",
    uiOrigin: env.HUSH_UI_ORIGIN ?? "http://localhost:3000",
    signupMode: signup,
    masterKeys: parseKeyring(readSecret(env, "HUSH_MASTER_KEYS", "master_keys")),
    proxySecret: readSecret(env, "HUSH_PROXY_SECRET", "proxy_secret"),
    betterAuthSecret: readSecret(env, "BETTER_AUTH_SECRET", "better_auth_secret"),
    logLevel: level as LogLevel,
    version: pkg.version,
    // Railway sets RAILWAY_ENVIRONMENT_ID on every deployment and X-Real-IP on every public request.
    edgeIpHeader: env.RAILWAY_ENVIRONMENT_ID ? "x-real-ip" : undefined,
  };
}
