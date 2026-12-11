import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { CliError, EXIT } from "./errors";

export type ProjectFile = {
  api?: string;
  org?: string;
  project?: string;
  environment?: string;
  required?: string[];
};

export type HostEntry = { token: string; tokenId: string; orgSlug: string };
export type Credentials = { version: 1; hosts: Record<string, HostEntry> };

export const PROJECT_FILE = ".quickie.json";

export function configDir(env = process.env): string {
  if (env.QUICKIE_CONFIG_DIR) return env.QUICKIE_CONFIG_DIR;
  const base = env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  return join(base, "quickie");
}

export function credentialsPath(env = process.env): string {
  return join(configDir(env), "credentials.json");
}

/** Walk up from `cwd` until a `.quickie.json`, a `.git` directory, or the root. */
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
    if (c.version !== 1 || typeof c.hosts !== "object") throw new Error();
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
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(c, null, 2)}\n`, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, p);
}

export function normalizeApiUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error();
    return u.origin + u.pathname.replace(/\/+$/, "");
  } catch {
    throw new CliError(`invalid API URL: ${url}`, EXIT.usage);
  }
}

/** D2: `--api` > `QUICKIE_API_URL` > `.quickie.json api` > the only host in credentials. */
export function resolveApiUrl(flag: string | undefined, pf: ProjectFile | undefined, env = process.env): string {
  const direct = flag ?? env.QUICKIE_API_URL ?? pf?.api;
  if (direct) return normalizeApiUrl(direct);
  const hosts = Object.keys(readCredentials(env).hosts);
  if (hosts.length === 1 && hosts[0]) return hosts[0];
  if (hosts.length > 1) throw new CliError("more than one API host is logged in; pass --api", EXIT.usage);
  throw new CliError("no API URL: pass --api, set QUICKIE_API_URL, or run quickie login", EXIT.usage);
}

/** D2: `QUICKIE_TOKEN` > credentials for the resolved API URL. */
export function resolveToken(apiUrl: string, env = process.env): string {
  if (env.QUICKIE_TOKEN) return env.QUICKIE_TOKEN;
  const entry = readCredentials(env).hosts[apiUrl];
  if (entry) return entry.token;
  throw new CliError(`not logged in to ${apiUrl}; run: quickie login --api ${apiUrl}`, EXIT.auth);
}
