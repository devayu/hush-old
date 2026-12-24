import { createHmac, timingSafeEqual } from "node:crypto";
import type { VercelEnvItem, VercelProjectItem, VercelTarget } from "@hush/shared";
import type { Config } from "../config";

export type VercelConfig = NonNullable<Config["vercel"]>;
export type Installation = { installationId: string; teamId: string | null };

/** `status` 0 means Vercel did not answer. The message never carries what Vercel sent: it can hold submitted values. */
export class VercelError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`vercel ${status} ${code}`);
    this.name = "VercelError";
  }
  /** The installation was removed or switched off, so no later try can work. */
  get gone(): boolean {
    return this.code === "invalid_grant" || this.code === "integration_configuration_disabled";
  }
}

const INTERACTIVE_MS = 8_000;
const BACKGROUND_MS = 30_000;
/** Vercel documents no maximum per create request, so stay modest. */
const CHUNK = 50;
const PROJECT_PAGES = 5;
const RENEW_BEFORE_MS = 5 * 60_000;

export function createVercelClient(config: VercelConfig) {
  const api = config.apiUrl ?? "https://api.vercel.com";
  const site = config.siteUrl ?? "https://vercel.com";
  /** In memory only. */
  const tokens = new Map<string, { token: string; until: number }>();

  async function send(url: URL, init: RequestInit, timeoutMs: number): Promise<unknown> {
    let res: Response;
    let json: unknown;
    try {
      res = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
      json = await res.json().catch(() => null);
    } catch {
      throw new VercelError(0, "unreachable");
    }
    // Saving variables answers 400 when none was taken, and still says why for each.
    if (res.ok || Array.isArray((json as { failed?: unknown } | null)?.failed)) return json;
    // The token endpoint answers `{ error: "code" }`, the API `{ error: { code } }`.
    const error = (json as { error?: unknown } | null)?.error;
    const code = typeof error === "string" ? error : (error as { code?: unknown } | undefined)?.code;
    throw new VercelError(res.status, typeof code === "string" && /^[\w-]{1,64}$/.test(code) ? code : "unknown");
  }

  function oauth(fields: Record<string, string>): Promise<unknown> {
    const body = new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      ...fields,
    });
    return send(new URL("/v2/oauth/access_token", api), { method: "POST", body }, INTERACTIVE_MS);
  }

  async function tokenFor(installationId: string): Promise<string> {
    const known = tokens.get(installationId);
    if (known && known.until > Date.now()) return known.token;
    const res = (await oauth({ grant_type: "client_credentials", installation_id: installationId })) as {
      access_token?: unknown;
      expires_in?: unknown;
    } | null;
    if (typeof res?.access_token !== "string") throw new VercelError(502, "no_token");
    const seconds = typeof res.expires_in === "number" ? res.expires_in : 0;
    tokens.set(installationId, {
      token: res.access_token,
      until: Date.now() + Math.max(0, seconds * 1000 - RENEW_BEFORE_MS),
    });
    return res.access_token;
  }

  async function call(
    to: Installation,
    method: "GET" | "POST" | "DELETE",
    path: string,
    opts: { query?: Record<string, string>; body?: unknown; timeoutMs?: number } = {},
  ): Promise<unknown> {
    const url = new URL(path, api);
    for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
    if (to.teamId) url.searchParams.set("teamId", to.teamId);
    for (let attempt = 0; ; attempt++) {
      const token = await tokenFor(to.installationId);
      try {
        return await send(
          url,
          {
            method,
            headers: {
              authorization: `Bearer ${token}`,
              accept: "application/json",
              ...(opts.body === undefined ? {} : { "content-type": "application/json" }),
            },
            body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
          },
          opts.timeoutMs ?? INTERACTIVE_MS,
        );
      } catch (e) {
        // A token can be cut short on Vercel's side. Ask for a new one, once.
        if (!(e instanceof VercelError) || e.status !== 401 || attempt > 0) throw e;
        tokens.delete(to.installationId);
      }
    }
  }

  const envPath = (projectId: string, version: "v9" | "v10") =>
    `/${version}/projects/${encodeURIComponent(projectId)}/env`;

  return {
    installUrl(state: string): string {
      const url = new URL(`/integrations/${encodeURIComponent(config.slug)}/new`, site);
      url.searchParams.set("state", state);
      return url.href;
    },

    /** Finishes an installation. The access token in the answer is not used. */
    async exchange(code: string, redirectUri: string): Promise<Installation & { vercelUserId: string | null }> {
      const res = (await oauth({ code, redirect_uri: redirectUri })) as {
        installation_id?: unknown;
        team_id?: unknown;
        user_id?: unknown;
      } | null;
      if (typeof res?.installation_id !== "string" || !res.installation_id) {
        throw new VercelError(502, "no_installation");
      }
      return {
        installationId: res.installation_id,
        teamId: typeof res.team_id === "string" ? res.team_id : null,
        vercelUserId: typeof res.user_id === "string" ? res.user_id : null,
      };
    },

    /** Drops a cached token, for a connection that ended. */
    forget: (installationId: string) => void tokens.delete(installationId),

    async teamName(to: Installation): Promise<string> {
      if (!to.teamId) return "Personal account";
      const team = (await call(to, "GET", `/v2/teams/${encodeURIComponent(to.teamId)}`)) as { name?: unknown } | null;
      return typeof team?.name === "string" && team.name ? team.name.slice(0, 120) : to.teamId;
    },

    async projects(to: Installation): Promise<{ projects: VercelProjectItem[]; partial: boolean }> {
      const projects: VercelProjectItem[] = [];
      const query: Record<string, string> = { limit: "100" };
      for (let page = 0; page < PROJECT_PAGES; page++) {
        const res = (await call(to, "GET", "/v10/projects", { query })) as {
          projects?: unknown;
          pagination?: { next?: string | number | null };
        } | null;
        const list = Array.isArray(res) ? res : res?.projects;
        if (!Array.isArray(list)) throw new VercelError(502, "bad_answer");
        for (const p of list as { id?: unknown; name?: unknown }[]) {
          if (typeof p.id === "string" && typeof p.name === "string") projects.push({ id: p.id, name: p.name });
        }
        const next = Array.isArray(res) ? null : res?.pagination?.next;
        if (next === null || next === undefined) return { projects, partial: false };
        // A number is the time to list back from, a string is a continuation token.
        query[typeof next === "number" ? "until" : "from"] = String(next);
      }
      return { projects, partial: true };
    },

    async project(to: Installation, id: string): Promise<VercelProjectItem> {
      const p = (await call(to, "GET", `/v9/projects/${encodeURIComponent(id)}`)) as {
        id?: unknown;
        name?: unknown;
      } | null;
      if (typeof p?.id !== "string" || typeof p.name !== "string") throw new VercelError(502, "bad_answer");
      return { id: p.id, name: p.name };
    },

    /** The production deployment people see, and the newest one, which may still be building or have failed. */
    async production(to: Installation, id: string): Promise<{ name: string; live?: Deployment; newest?: Deployment }> {
      const p = (await call(to, "GET", `/v9/projects/${encodeURIComponent(id)}`)) as {
        name?: unknown;
        targets?: { production?: unknown } | null;
        latestDeployments?: unknown;
      } | null;
      if (typeof p?.name !== "string") throw new VercelError(502, "bad_answer");
      let list: unknown = p.latestDeployments;
      try {
        // Complete, but only answered once hush may see deployments.
        const query = { projectId: id, target: "production", limit: "20" };
        const res = (await call(to, "GET", "/v6/deployments", { query })) as { deployments?: unknown } | null;
        list = res?.deployments;
      } catch (e) {
        if (!(e instanceof VercelError) || e.status !== 403 || e.gone) throw e;
      }
      const all = (Array.isArray(list) ? list : []).filter((d) => d?.target === "production").map(deployment);
      // Vercel names a deployment here as soon as its build starts, so on its own it does not mean live.
      const named = deployment(p.targets?.production);
      const known = [named, ...all].filter((d) => d !== undefined).sort((a, b) => b.createdAt - a.createdAt);
      const live = named?.state === "READY" ? named : known.find((d) => d.state === "READY");
      return { name: p.name, live, newest: known[0] };
    },

    /** Builds the same code again. The new deployment gets the variables of now (checked live on 2026-12-24). */
    async redeploy(to: Installation, name: string, deploymentId: string): Promise<void> {
      try {
        await call(to, "POST", "/v13/deployments", {
          query: { forceNew: "1" },
          body: { name, deploymentId, target: "production", meta: { action: "redeploy" } },
          timeoutMs: BACKGROUND_MS,
        });
      } catch (e) {
        // hush just read this deployment, so "not found" too means it may not touch it.
        if (e instanceof VercelError && !e.gone && (e.status === 403 || e.status === 404)) {
          throw new VercelError(403, "no_deploy_permission");
        }
        throw e;
      }
    },

    /** Every variable of a project. Fails rather than return part of the list, because the plan depends on it. */
    async listEnv(to: Installation, projectId: string, target: VercelTarget): Promise<VercelEnvItem[]> {
      const res = (await call(to, "GET", envPath(projectId, "v10"))) as {
        envs?: unknown;
        pagination?: { next?: unknown };
        hiddenProductionEnvCount?: unknown;
      } | null;
      if (Array.isArray(res)) return res as VercelEnvItem[];
      if (!Array.isArray(res?.envs)) throw new VercelError(502, "bad_answer");
      if (res.pagination?.next) throw new VercelError(502, "partial_list");
      if (target === "production" && Number(res.hiddenProductionEnvCount ?? 0) > 0) {
        throw new VercelError(403, "hidden_variables");
      }
      return res.envs as VercelEnvItem[];
    },

    /**
     * Saves write-only variables. `onSaved` runs after each request with the keys Vercel took, so a later failure
     * does not lose track of them, and answers whether to go on. Returns the keys Vercel refused.
     */
    async saveEnv(
      to: Installation,
      projectId: string,
      target: VercelTarget,
      values: [string, string][],
      onSaved: (keys: string[]) => boolean,
    ): Promise<{ key: string; code: string }[]> {
      const refused: { key: string; code: string }[] = [];
      for (let i = 0; i < values.length; i += CHUNK) {
        const chunk = values.slice(i, i + CHUNK);
        const res = (await call(to, "POST", envPath(projectId, "v10"), {
          query: { upsert: "true" },
          body: chunk.map(([key, value]) => ({ key, value, type: "sensitive", target: [target] })),
          timeoutMs: BACKGROUND_MS,
        })) as { failed?: unknown } | null;
        const failed = new Map<string, string>();
        for (const f of Array.isArray(res?.failed) ? res.failed : []) {
          const e = (f as { error?: { code?: unknown; envVarKey?: unknown; key?: unknown } }).error;
          const key = e?.envVarKey ?? e?.key;
          const code = typeof e?.code === "string" && /^[\w-]{1,64}$/.test(e.code) ? e.code : "unknown";
          // Without a name nothing in this request can be trusted to have been saved.
          if (typeof key !== "string") throw new VercelError(400, code);
          failed.set(key, code);
        }
        for (const [key, code] of failed) refused.push({ key, code });
        if (!onSaved(chunk.map(([key]) => key).filter((key) => !failed.has(key)))) break;
      }
      return refused;
    },

    async removeEnv(to: Installation, projectId: string, id: string): Promise<void> {
      try {
        await call(to, "DELETE", `${envPath(projectId, "v9")}/${encodeURIComponent(id)}`);
      } catch (e) {
        // Already gone is what was wanted.
        if (!(e instanceof VercelError) || e.status !== 404) throw e;
      }
    },

    /** Vercel signs webhooks with the integration's secret. */
    verifyWebhook(body: Uint8Array, signature: string | undefined): boolean {
      const expected = createHmac("sha1", config.clientSecret).update(body).digest();
      const given = Buffer.from(signature ?? "", "hex");
      return given.length === expected.length && timingSafeEqual(given, expected);
    },
  };
}

export type Deployment = { id: string; createdAt: number; state: string };

/** Vercel names these fields differently from one endpoint to the next. */
function deployment(raw: unknown): Deployment | undefined {
  const d = raw as
    | { [k in "id" | "uid" | "createdAt" | "created" | "readyState" | "state"]?: unknown }
    | null
    | undefined;
  const id = d?.id ?? d?.uid;
  const createdAt = d?.createdAt ?? d?.created;
  const state = d?.readyState ?? d?.state;
  if (typeof id !== "string" || typeof createdAt !== "number") return undefined;
  return { id, createdAt, state: typeof state === "string" ? state : "" };
}

export type VercelClient = ReturnType<typeof createVercelClient>;

/** What a person can do about it. */
export function explainVercelError(e: VercelError): string {
  if (e.gone) return "Vercel no longer lets hush in. Connect Vercel again.";
  if (e.code === "no_deploy_permission") {
    return "Vercel doesn't let hush redeploy yet. In Vercel, open Integrations, choose hush and approve the new permission.";
  }
  if (e.code === "hidden_variables") return "hush can't see all production variables in Vercel, so it changed nothing.";
  if (e.status === 0 || e.status === 429 || e.status >= 500) return "Vercel didn't answer.";
  if (e.status === 401 || e.status === 403) return "Vercel refused. Check that hush has access to this project there.";
  if (e.status === 404) return "Vercel can't find this project, or hush has no access to it.";
  return `Vercel refused the change (${e.code}).`;
}
