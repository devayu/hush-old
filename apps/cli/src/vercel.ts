import type { VercelEnvItem, VercelTarget } from "@hush/shared";
import { CliError, EXIT } from "./errors";

declare const HUSH_RELEASE: boolean | undefined;

export type VercelLink = { token: string; projectId: string; teamId?: string };

/** Items per create request. Vercel documents no maximum, so stay modest. */
const CHUNK = 50;

/** The override exists for tests only, like the test keychain: the Vercel token must never go elsewhere. */
function apiBase(env: NodeJS.ProcessEnv): string {
  if (typeof HUSH_RELEASE === "undefined" && env.NODE_ENV === "test" && env.HUSH_TEST_VERCEL_API) {
    return env.HUSH_TEST_VERCEL_API;
  }
  return "https://api.vercel.com";
}

async function call(link: VercelLink, path: string, query: Record<string, string> = {}, body?: unknown) {
  const url = new URL(`${apiBase(process.env)}${path}`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  if (link.teamId) url.searchParams.set("teamId", link.teamId);
  let res: Response;
  try {
    res = await fetch(url, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: `Bearer ${link.token}`,
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    const reason = e instanceof Error && e.name === "TimeoutError" ? "timeout" : "connection failed";
    throw new CliError(`Vercel API unreachable (${reason})`, EXIT.network);
  }
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | unknown[] | null;
  if (res.ok) {
    if (json === null) throw new CliError("Vercel sent a response hush could not read", EXIT.general);
    return json;
  }
  // Only the code is shown: Vercel error objects can carry the submitted value.
  const code = (json as { error?: { code?: unknown } } | null)?.error?.code;
  const label = `HTTP ${res.status}${typeof code === "string" ? `, ${code}` : ""}`;
  if (res.status === 401 || res.status === 403) {
    throw new CliError(`Vercel refused the request (${label}); check VERCEL_TOKEN and its team access`, EXIT.auth);
  }
  if (res.status === 404) {
    throw new CliError(
      `Vercel project ${link.projectId} not found (${label}); check the project and team`,
      EXIT.general,
    );
  }
  throw new CliError(`Vercel API error (${label})`, res.status >= 500 ? EXIT.network : EXIT.general);
}

const projectPath = (link: VercelLink) => `/projects/${encodeURIComponent(link.projectId)}`;

export async function getProjectName(link: VercelLink): Promise<string> {
  const res = (await call(link, `/v9${projectPath(link)}`)) as { name?: unknown };
  return typeof res.name === "string" ? res.name : link.projectId;
}

/** Every variable of the project. Fails instead of returning a partial list, because the push plan depends on it. */
export async function listProjectEnv(link: VercelLink, target: VercelTarget): Promise<VercelEnvItem[]> {
  const res = await call(link, `/v10${projectPath(link)}/env`);
  if (Array.isArray(res)) return res as VercelEnvItem[];
  if (!Array.isArray(res.envs)) throw new CliError("Vercel sent a response hush could not read", EXIT.general);
  if ((res.pagination as { next?: unknown } | undefined)?.next) {
    throw new CliError("Vercel returned only part of the variable list; nothing was pushed", EXIT.general);
  }
  if (target === "production" && Number(res.hiddenProductionEnvCount ?? 0) > 0) {
    throw new CliError(
      "this Vercel token cannot see all production variables; use one with production access",
      EXIT.auth,
    );
  }
  return res.envs as VercelEnvItem[];
}

/** Upserts `values` as write-only (`sensitive`) variables. Returns the keys Vercel rejected. */
export async function pushProjectEnv(
  link: VercelLink,
  target: VercelTarget,
  values: Record<string, string>,
): Promise<{ key: string; code: string }[]> {
  const entries = Object.entries(values);
  const failed: { key: string; code: string }[] = [];
  for (let i = 0; i < entries.length; i += CHUNK) {
    const body = entries
      .slice(i, i + CHUNK)
      .map(([key, value]) => ({ key, value, type: "sensitive", target: [target] }));
    let res: { failed?: unknown };
    try {
      res = (await call(link, `/v10${projectPath(link)}/env`, { upsert: "true" }, body)) as typeof res;
    } catch (e) {
      if (i === 0 || !(e instanceof CliError)) throw e;
      throw new CliError(`${e.message}; stopped after ${i} of ${entries.length} keys, run it again`, e.exitCode);
    }
    for (const f of Array.isArray(res.failed) ? res.failed : []) {
      const err = (f as { error?: { code?: unknown; envVarKey?: unknown; key?: unknown } }).error;
      const key = err?.envVarKey ?? err?.key;
      failed.push({
        key: typeof key === "string" ? key : "(unknown key)",
        code: typeof err?.code === "string" ? err.code : "unknown",
      });
    }
  }
  return failed;
}
