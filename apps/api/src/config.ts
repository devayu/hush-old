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
  /** Resend. Turns on email verification, password reset by email and security notices. */
  email?: { apiKey: string; from: string };
  /** GitHub OAuth app. Turns on "Continue with GitHub". */
  github?: { clientId: string; clientSecret: string };
  /** Cloudflare Turnstile. Sign-up with email then needs a passed bot check. */
  turnstile?: { siteKey: string; secret: string };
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

export function loadConfig(env: Env = process.env): Config {
  const production = env.NODE_ENV === "production";
  const signup = env.HUSH_SIGNUP ?? (production ? "closed" : "first-user");
  const email = loadEmail(env);
  const github = loadGithub(env);
  const turnstile = loadTurnstile(env);
  // An account that only has GitHub confirms sensitive changes with an emailed code.
  if (github && !email) throw new ConfigError("GitHub sign-in needs email: set RESEND_API_KEY and HUSH_EMAIL_FROM");
  if (production) {
    if (!env.HUSH_DB_PATH || !isAbsolute(env.HUSH_DB_PATH))
      throw new ConfigError("production requires an absolute HUSH_DB_PATH");
    if (!env.HUSH_UI_ORIGIN?.startsWith("https://") || new URL(env.HUSH_UI_ORIGIN).origin !== env.HUSH_UI_ORIGIN)
      throw new ConfigError("production requires an HTTPS HUSH_UI_ORIGIN");
    if (env.HUSH_MASTER_KEYS) throw new ConfigError("production requires a master key file");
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
    masterKeys: parseKeyring(readSecret(env, "HUSH_MASTER_KEYS", "master_keys")),
    proxySecret: readSecret(env, "HUSH_PROXY_SECRET", "proxy_secret"),
    betterAuthSecret: readSecret(env, "BETTER_AUTH_SECRET", "better_auth_secret"),
    logLevel: level as LogLevel,
    version: pkg.version,
    // Railway sets RAILWAY_ENVIRONMENT_ID on every deployment and X-Real-IP on every public request.
    edgeIpHeader: env.RAILWAY_ENVIRONMENT_ID ? "x-real-ip" : undefined,
    email,
    github,
    turnstile,
  };
}
