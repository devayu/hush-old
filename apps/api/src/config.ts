import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pkg from "../package.json" with { type: "json" };
import { type Keyring, parseKeyring } from "./crypto/keyring";

export type LogLevel = "debug" | "info" | "warn" | "error";

export type Config = {
  port: number;
  dbPath: string;
  uiOrigin: string;
  signupMode: "first-user" | "open";
  masterKeys: Keyring;
  proxySecret: string;
  betterAuthSecret: string;
  logLevel: LogLevel;
  version: string;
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
  const signup = env.QUICKIE_SIGNUP ?? "first-user";
  if (signup !== "first-user" && signup !== "open") {
    throw new ConfigError("QUICKIE_SIGNUP must be first-user or open");
  }
  const level = env.QUICKIE_LOG_LEVEL ?? "info";
  if (!["debug", "info", "warn", "error"].includes(level)) {
    throw new ConfigError("QUICKIE_LOG_LEVEL must be debug, info, warn or error");
  }
  const port = Number(env.PORT ?? 8787);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new ConfigError("PORT is invalid");

  return {
    port,
    dbPath: env.QUICKIE_DB_PATH ?? "./data/quickie.db",
    uiOrigin: env.QUICKIE_UI_ORIGIN ?? "http://localhost:3000",
    signupMode: signup,
    masterKeys: parseKeyring(readSecret(env, "QUICKIE_MASTER_KEYS", "master_keys")),
    proxySecret: readSecret(env, "QUICKIE_PROXY_SECRET", "proxy_secret"),
    betterAuthSecret: readSecret(env, "BETTER_AUTH_SECRET", "better_auth_secret"),
    logLevel: level as LogLevel,
    version: pkg.version,
  };
}
