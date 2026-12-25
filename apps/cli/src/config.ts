import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DEFAULT_API_URL, type MeResponse } from "@hush/shared";
import { CliError, EXIT } from "./errors";
import { getMe } from "./http";
import { tokenAccount, tokenKeychain } from "./keychain";

export type ProjectFile = {
  api?: string;
  org?: string;
  project?: string;
  environment?: string;
  required?: string[];
  /** Keys each `hush push` destination gets. Without a list it gets every key. */
  push?: { vercel?: string[] };
};

type HostEntry = {
  /** Left out when the system keychain holds it. */
  token?: string;
  tokenId: string;
  orgSlug: string;
  /** Made by signing in through the browser, so nobody else uses this token. */
  login?: true;
};
export type Credentials = { version: 1; hosts: Record<string, HostEntry> };

export type TokenInfo = {
  token: string;
  tokenId?: string;
  credOrgSlug?: string;
  fromEnv: boolean;
};

export type CommonFlags = {
  api?: string;
  org?: string;
  project?: string;
  env?: string;
};

export type ResolvedTarget = {
  apiUrl: string;
  token: string;
  tokenId?: string;
  org: string;
  project: string;
  env: string;
  projectFile?: ProjectFile;
};

export type ResolvedOrgContext = {
  apiUrl: string;
  token: string;
  tokenId?: string;
  org: string;
  projectFile?: ProjectFile;
};

export const PROJECT_FILE = ".hush.json";

export function nonEmpty(v: string | undefined): string | undefined {
  return v !== undefined && v.length > 0 ? v : undefined;
}

export function isProdEnv(slug: string): boolean {
  return slug === "prod" || slug === "production" || slug.startsWith("prod-");
}

export function configDir(env = process.env): string {
  const override = nonEmpty(env.HUSH_CONFIG_DIR);
  if (override) return override;
  const base = nonEmpty(env.XDG_CONFIG_HOME) ?? join(homedir(), ".config");
  return join(base, "hush");
}

export function credentialsPath(env = process.env): string {
  return join(configDir(env), "credentials.json");
}

/** Walk up from `cwd` until a `.hush.json`, a `.git` directory, or the root. */
export function findProjectFile(cwd = process.cwd()): { path: string; data: ProjectFile } | null {
  let dir = cwd;
  for (;;) {
    const p = join(dir, PROJECT_FILE);
    if (existsSync(p)) {
      try {
        return { path: p, data: JSON.parse(readFileSync(p, "utf8")) as ProjectFile };
      } catch {
        throw new CliError(`${p} is not valid JSON`, EXIT.usage);
      }
    }
    if (existsSync(join(dir, ".git"))) return null;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

export function readCredentials(env = process.env): Credentials {
  const p = credentialsPath(env);
  if (!existsSync(p)) return { version: 1, hosts: {} };
  const mode = statSync(p).mode & 0o777;
  if (mode & 0o077) {
    throw new CliError(`${p} is readable by other users (mode ${mode.toString(8)}); run: chmod 600 ${p}`, EXIT.usage);
  }
  try {
    const c = JSON.parse(readFileSync(p, "utf8")) as Credentials;
    if (c.version !== 1 || typeof c.hosts !== "object" || c.hosts === null) throw new Error();
    return c;
  } catch {
    throw new CliError(`${p} is not a valid credentials file`, EXIT.usage);
  }
}

/** Atomic write with mode 0600 in a 0700 directory. */
export function writeCredentials(c: Credentials, env = process.env): void {
  const dir = configDir(env);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const p = credentialsPath(env);
  const tmp = `${p}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(c, null, 2)}\n`, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, p);
}

export function normalizeApiUrl(url: string): string {
  try {
    const u = new URL(url);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    if (u.username || u.password || (u.protocol !== "https:" && !(u.protocol === "http:" && local))) throw new Error();
    return u.origin + u.pathname.replace(/\/+$/, "");
  } catch {
    throw new CliError("invalid API URL: use HTTPS or local HTTP", EXIT.usage);
  }
}

/** True when the user has logged in to this host before. */
export function isKnownHost(apiUrl: string, env = process.env): boolean {
  return Object.hasOwn(readCredentials(env).hosts, apiUrl);
}

/**
 * `--api` > `HUSH_API_URL` > `.hush.json api` > the only host in credentials > hosted hush.
 * `HUSH_TOKEN` is not tied to a host, and `.hush.json` comes from whatever repo is checked out,
 * so that file alone may not choose where the token is sent.
 */
export function resolveApiUrl(flag: string | undefined, pf: ProjectFile | undefined, env = process.env): string {
  const direct = nonEmpty(flag) ?? nonEmpty(env.HUSH_API_URL);
  if (direct) return normalizeApiUrl(direct);
  const fromFile = nonEmpty(pf?.api);
  if (fromFile) {
    const apiUrl = normalizeApiUrl(fromFile);
    if (nonEmpty(env.HUSH_TOKEN) && !isKnownHost(apiUrl, env)) {
      throw new CliError(
        `refusing to send HUSH_TOKEN to ${apiUrl}, which only ${PROJECT_FILE} names; if you trust it, set HUSH_API_URL=${apiUrl}`,
        EXIT.usage,
      );
    }
    return apiUrl;
  }
  const hosts = Object.keys(readCredentials(env).hosts);
  if (hosts.length === 1 && hosts[0]) return normalizeApiUrl(hosts[0]);
  if (hosts.length > 1) throw new CliError("more than one API host is logged in; pass --api", EXIT.usage);
  return DEFAULT_API_URL;
}

/** Keeps the token in the system keychain, or in the credentials file when there is none. Says which. */
export async function saveLogin(
  apiUrl: string,
  { token, ...entry }: HostEntry & { token: string },
  env = process.env,
): Promise<"keychain" | "file"> {
  const dir = configDir(env);
  const keychain = tokenKeychain(env);
  const account = tokenAccount(dir, apiUrl);
  let kept = false;
  if (keychain) {
    try {
      await keychain.set(account, token);
      kept = (await keychain.get(account)) === token;
    } catch {
      // No keychain here, as on a server.
    }
  }
  const creds = readCredentials(env);
  creds.hosts[apiUrl] = kept ? entry : { token, ...entry };
  writeCredentials(creds, env);
  return kept ? "keychain" : "file";
}

export async function forgetLogin(apiUrl: string, env = process.env): Promise<void> {
  const creds = readCredentials(env);
  if (!Object.hasOwn(creds.hosts, apiUrl)) return;
  const dir = configDir(env);
  await tokenKeychain(env)?.del(tokenAccount(dir, apiUrl));
  delete creds.hosts[apiUrl];
  writeCredentials(creds, env);
}

async function storedToken(apiUrl: string, entry: HostEntry, env: NodeJS.ProcessEnv): Promise<string> {
  if (entry.token) return entry.token;
  const dir = configDir(env);
  const token = await tokenKeychain(env)
    ?.get(tokenAccount(dir, apiUrl))
    .catch(() => null);
  if (token) return token;
  throw new CliError(
    "couldn't read your sign-in from the system keychain. Unlock it and try again, or run hush login. Over SSH, set HUSH_TOKEN",
    EXIT.auth,
  );
}

/** `HUSH_TOKEN` > credentials for the resolved API URL. */
export async function resolveTokenInfo(apiUrl: string, env = process.env): Promise<TokenInfo> {
  const envTok = nonEmpty(env.HUSH_TOKEN);
  if (envTok) return { token: envTok, fromEnv: true };
  const entry = readCredentials(env).hosts[apiUrl];
  if (entry) {
    const token = await storedToken(apiUrl, entry, env);
    return { token, tokenId: entry.tokenId, credOrgSlug: entry.orgSlug, fromEnv: false };
  }
  throw new CliError(
    `not logged in to ${apiUrl}; run: ${apiUrl === DEFAULT_API_URL ? "hush login" : `hush login --api ${apiUrl}`}`,
    EXIT.auth,
  );
}

/** `-p/--project` > `HUSH_PROJECT` > `.hush.json project` > error exit 2. */
export function resolveProject(flag: string | undefined, pf: ProjectFile | undefined, env = process.env): string {
  const project = nonEmpty(flag) ?? nonEmpty(env.HUSH_PROJECT) ?? nonEmpty(pf?.project);
  if (!project) throw new CliError("no project: pass -p, set HUSH_PROJECT, or run hush init", EXIT.usage);
  return project;
}

/** `-e/--env` > `HUSH_ENV` > `.hush.json environment` > error exit 2. */
export function resolveEnv(flag: string | undefined, pf: ProjectFile | undefined, env = process.env): string {
  const envSlug = nonEmpty(flag) ?? nonEmpty(env.HUSH_ENV) ?? nonEmpty(pf?.environment);
  if (!envSlug) throw new CliError("no environment: pass -e, set HUSH_ENV, or run hush init", EXIT.usage);
  return envSlug;
}

/** `--org` > `HUSH_ORG` > `.hush.json org` > the token's org (from credentials or `GET /v1/me`). */
export async function resolveOrg(
  flag: string | undefined,
  pf: ProjectFile | undefined,
  apiUrl: string,
  tokenInfo: TokenInfo,
  opts: { env?: NodeJS.ProcessEnv; fetchMe?: (apiUrl: string, token: string) => Promise<MeResponse> } = {},
): Promise<string> {
  const env = opts.env ?? process.env;
  const direct = nonEmpty(flag) ?? nonEmpty(env.HUSH_ORG) ?? nonEmpty(pf?.org);
  if (direct) return direct;
  if (!tokenInfo.fromEnv && nonEmpty(tokenInfo.credOrgSlug)) return tokenInfo.credOrgSlug as string;
  const me = await (opts.fetchMe ?? getMe)(apiUrl, tokenInfo.token);
  const slug = me.orgs[0]?.slug;
  if (!slug) throw new CliError("no org for this token", EXIT.auth);
  return slug;
}

/** Resolves the full target (apiUrl, token, org, project, env). */
export async function resolveTarget(
  flags: CommonFlags,
  opts: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    fetchMe?: (apiUrl: string, token: string) => Promise<MeResponse>;
  } = {},
): Promise<ResolvedTarget> {
  const env = opts.env ?? process.env;
  const pf = findProjectFile(opts.cwd)?.data;
  const apiUrl = resolveApiUrl(flags.api, pf, env);
  const tokenInfo = await resolveTokenInfo(apiUrl, env);
  const project = resolveProject(flags.project, pf, env);
  const envSlug = resolveEnv(flags.env, pf, env);
  const org = await resolveOrg(flags.org, pf, apiUrl, tokenInfo, { env, fetchMe: opts.fetchMe });
  return {
    apiUrl,
    token: tokenInfo.token,
    tokenId: tokenInfo.tokenId,
    org,
    project,
    env: envSlug,
    projectFile: pf,
  };
}

/** Resolves org-level context (apiUrl, token, org) without requiring project or env. */
export async function resolveOrgContext(
  flags: Pick<CommonFlags, "api" | "org">,
  opts: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    fetchMe?: (apiUrl: string, token: string) => Promise<MeResponse>;
  } = {},
): Promise<ResolvedOrgContext> {
  const env = opts.env ?? process.env;
  const pf = findProjectFile(opts.cwd)?.data;
  const apiUrl = resolveApiUrl(flags.api, pf, env);
  const tokenInfo = await resolveTokenInfo(apiUrl, env);
  const org = await resolveOrg(flags.org, pf, apiUrl, tokenInfo, { env, fetchMe: opts.fetchMe });
  return {
    apiUrl,
    token: tokenInfo.token,
    tokenId: tokenInfo.tokenId,
    org,
    projectFile: pf,
  };
}
