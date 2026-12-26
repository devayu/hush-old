import { existsSync, readFileSync } from "node:fs";
import type { BlockList } from "node:net";
import { isAbsolute, join } from "node:path";
import pkg from "../package.json" with { type: "json" };
import { type Keyring, parseKeyring } from "./crypto/keyring";
import { type KmsConfig, parseKmsConfig } from "./crypto/kms";
import { checkRecoveryKey } from "./crypto/recovery";
import { parseRanges, RAILWAY_EDGE } from "./middleware/clientIp";

export type LogLevel = "debug" | "info" | "warn" | "error";

export type Config = {
  port: number;
  dbPath: string;
  uiOrigin: string;
  signupMode: "first-user" | "open" | "closed";
  /** Master keys this process holds. Without `kms`, the first one locks everything new. */
  masterKeys?: Keyring;
  /** Google Cloud KMS. Holds the master key instead of this process. */
  kms?: KmsConfig;
  /** Public recovery key. Every environment key is also locked with it. */
  recoveryKey?: string;
  proxySecret: string;
  betterAuthSecret: string;
  logLevel: LogLevel;
  version: string;
  /** Where the trusted edge connects from. Only it may name the caller's IP, in `X-Real-IP`. */
  edge?: BlockList;
  /** Resend. Turns on email verification, password reset by email and security notices. */
  email?: { apiKey: string; from: string };
  /** GitHub OAuth app. Turns on "Continue with GitHub". */
  github?: { clientId: string; clientSecret: string };
  /** Cloudflare Turnstile. Sign-up with email then needs a passed bot check. */
  turnstile?: { siteKey: string; secret: string };
  /** Vercel integration. Turns on "Connect Vercel". The two addresses are only for a stand-in Vercel. */
  vercel?: { slug: string; clientId: string; clientSecret: string; apiUrl?: string; siteUrl?: string };
};

export class ConfigError extends Error {
  override name = "ConfigError";
}

type Env = Record<string, string | undefined>;

/** `$CREDENTIALS_DIRECTORY/<credName>` > file at `${envName}_FILE` > `${envName}` (dev only). */
function readSecret(env: Env, envName: string, credName: string): string {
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

/** Same lookup as `readSecret`; undefined when nothing is set. */
function optionalSecret(env: Env, envName: string, credName: string): string | undefined {
  try {
    return readSecret(env, envName, credName) || undefined;
  } catch (e) {
    if (e instanceof ConfigError) return undefined;
    throw e;
  }
}

function loadEmail(env: Env): Config["email"] {
  const apiKey = optionalSecret(env, "RESEND_API_KEY", "resend_api_key");
  const from = env.HUSH_EMAIL_FROM?.trim();
  if (!apiKey && !from) return undefined;
  if (!apiKey || !from) throw new ConfigError("email needs both RESEND_API_KEY and HUSH_EMAIL_FROM");
  return { apiKey, from };
}

function loadGithub(env: Env): Config["github"] {
  const clientId = env.GITHUB_CLIENT_ID?.trim();
  const clientSecret = optionalSecret(env, "GITHUB_CLIENT_SECRET", "github_client_secret");
  if (!clientId && !clientSecret) return undefined;
  if (!clientId || !clientSecret) {
    throw new ConfigError("GitHub sign-in needs both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET");
  }
  return { clientId, clientSecret };
}

function loadTurnstile(env: Env): Config["turnstile"] {
  const siteKey = env.TURNSTILE_SITE_KEY?.trim();
  const secret = optionalSecret(env, "TURNSTILE_SECRET_KEY", "turnstile_secret_key");
  if (!siteKey && !secret) return undefined;
  if (!siteKey || !secret)
    throw new ConfigError("the bot check needs both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY");
  return { siteKey, secret };
}

function loadVercel(env: Env, production: boolean): Config["vercel"] {
  const slug = env.VERCEL_INTEGRATION_SLUG?.trim();
  const clientId = env.VERCEL_CLIENT_ID?.trim();
  const clientSecret = optionalSecret(env, "VERCEL_CLIENT_SECRET", "vercel_client_secret");
  if (!slug && !clientId && !clientSecret) return undefined;
  if (!slug || !clientId || !clientSecret) {
    throw new ConfigError("Vercel needs VERCEL_INTEGRATION_SLUG, VERCEL_CLIENT_ID and VERCEL_CLIENT_SECRET");
  }
  const { HUSH_DEV_VERCEL_API: apiUrl, HUSH_DEV_VERCEL_SITE: siteUrl } = env;
  // Secrets go to this address, so production always uses Vercel's own.
  if (production && (apiUrl || siteUrl)) throw new ConfigError("production cannot use a stand-in Vercel");
  return { slug, clientId, clientSecret, apiUrl, siteUrl };
}

/** Railway sets RAILWAY_ENVIRONMENT_ID on every deployment. Elsewhere, HUSH_PROXY_RANGE names your own proxy's network. */
function loadEdge(env: Env): Config["edge"] {
  const range = env.HUSH_PROXY_RANGE?.trim() || (env.RAILWAY_ENVIRONMENT_ID ? RAILWAY_EDGE : undefined);
  try {
    return range ? parseRanges(range) : undefined;
  } catch {
    throw new ConfigError("HUSH_PROXY_RANGE must be address ranges such as 10.0.1.0/24");
  }
}

/** The master key: in Google Cloud KMS, in this process, or both while moving from one to the other. */
function loadKeys(env: Env, production: boolean): Pick<Config, "masterKeys" | "kms" | "recoveryKey"> {
  const resource = env.HUSH_KMS_KEY?.trim();
  const credentials = optionalSecret(env, "HUSH_KMS_CREDENTIALS", "kms_credentials");
  if (!resource !== !credentials) throw new ConfigError("KMS needs both HUSH_KMS_KEY and HUSH_KMS_CREDENTIALS");
  const local = resource
    ? optionalSecret(env, "HUSH_MASTER_KEYS", "master_keys")
    : readSecret(env, "HUSH_MASTER_KEYS", "master_keys");
  const recovery = env.HUSH_RECOVERY_KEY?.trim();
  // Google can close an account. Without a second way in, that would lose every value.
  if (production && resource && !recovery) throw new ConfigError("KMS in production needs HUSH_RECOVERY_KEY");
  try {
    return {
      masterKeys: local ? parseKeyring(local) : undefined,
      kms: resource && credentials ? parseKmsConfig(resource, credentials) : undefined,
      recoveryKey: recovery ? checkRecoveryKey(recovery) : undefined,
    };
  } catch (e) {
    throw new ConfigError(e instanceof Error ? e.message : "invalid key configuration");
  }
}

export function loadConfig(env: Env = process.env): Config {
  const production = env.NODE_ENV === "production";
  const signup = env.HUSH_SIGNUP ?? (production ? "closed" : "first-user");
  const email = loadEmail(env);
  const github = loadGithub(env);
  const turnstile = loadTurnstile(env);
  const vercel = loadVercel(env, production);
  // An account that only has GitHub confirms sensitive changes with an emailed code.
  if (github && !email) throw new ConfigError("GitHub sign-in needs email: set RESEND_API_KEY and HUSH_EMAIL_FROM");
  if (production) {
    if (!env.HUSH_DB_PATH || !isAbsolute(env.HUSH_DB_PATH))
      throw new ConfigError("production requires an absolute HUSH_DB_PATH");
    if (!env.HUSH_UI_ORIGIN?.startsWith("https://") || new URL(env.HUSH_UI_ORIGIN).origin !== env.HUSH_UI_ORIGIN)
      throw new ConfigError("production requires an HTTPS HUSH_UI_ORIGIN");
    if (env.HUSH_MASTER_KEYS || env.HUSH_KMS_CREDENTIALS)
      throw new ConfigError("production reads the master key and the KMS credentials from files");
    if (signup !== "closed" && !(signup === "open" && email && turnstile))
      throw new ConfigError(
        "production requires closed signup, or open signup with email and the bot check configured",
      );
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
    ...loadKeys(env, production),
    proxySecret: readSecret(env, "HUSH_PROXY_SECRET", "proxy_secret"),
    betterAuthSecret: readSecret(env, "BETTER_AUTH_SECRET", "better_auth_secret"),
    logLevel: level as LogLevel,
    version: pkg.version,
    edge: loadEdge(env),
    email,
    github,
    turnstile,
    vercel,
  };
}
