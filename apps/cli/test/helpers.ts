import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type {
  MeResponse,
  ProjectDetailResponse,
  ProjectsListResponse,
  SecretBatchResponse,
  SecretRevealResponse,
  SecretsListResponse,
  SecretWriteResponse,
  TokenCreateResponse,
  TokenMeta,
  TokensListResponse,
} from "@hush/shared";

export const CLI = join(import.meta.dir, "../src/index.ts");
/** How tests start hush. `HUSH_TEST_CLI=/path/to/hush` runs them against the built file, on Node. */
export const HUSH = process.env.HUSH_TEST_CLI ? ["node", process.env.HUSH_TEST_CLI] : ["bun", CLI];

type MockToken = {
  token: string;
  meta: TokenMeta;
};

type MockEnv = {
  id: string;
  slug: string;
  name: string;
  position: number;
  revision: number;
  secrets: Map<string, { value: string; version: number; updatedAt: string }>;
};

type MockProject = {
  id: string;
  slug: string;
  name: string;
  envs: Map<string, MockEnv>;
};

type ExportHit = {
  org: string;
  project: string;
  env: string;
  ifNoneMatch: string | null;
  status: number;
};

export type MockApiServer = {
  url: string;
  server: ReturnType<typeof Bun.serve>;
  orgSlug: string;
  token: string;
  tokenId: string;
  tokens: Map<string, MockToken>;
  projects: Map<string, MockProject>;
  exportHits: ExportHit[];
  revokedTokenIds: string[];
  /** Optional status override for all `/export` requests (e.g. 500, 503). */
  forceExportStatus: number | null;
  setSecret(project: string, env: string, key: string, value: string): void;
  deleteEnv(project: string, env: string): void;
  revokeToken(token: string): void;
  stop(): void;
};

function errorJson(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message, requestId: "req-test" } }, { status });
}

/**
 * Ephemeral `Bun.serve({ port: 0 })` mock API with the API's routes
 * with ETag/304 export semantics, revision bumps, and request counting.
 */
export function startMockApi(opts: { orgSlug?: string } = {}): MockApiServer {
  const orgSlug = opts.orgSlug ?? "me";
  const projects = new Map<string, MockProject>();
  const tokens = new Map<string, MockToken>();
  const exportHits: ExportHit[] = [];
  const revokedTokenIds: string[] = [];

  const makeEnv = (id: string, slug: string, name: string, position: number): MockEnv => ({
    id,
    slug,
    name,
    position,
    revision: 0,
    secrets: new Map(),
  });

  const demo: MockProject = {
    id: "proj-demo",
    slug: "demo",
    name: "Demo App",
    envs: new Map([
      ["dev", makeEnv("env-dev", "dev", "Development", 0)],
      ["staging", makeEnv("env-staging", "staging", "Staging", 1)],
      ["prod", makeEnv("env-prod", "prod", "Production", 2)],
    ]),
  };
  projects.set("demo", demo);

  const primaryToken = `hush_${randomBytes(32).toString("base64url")}`;
  const primaryTokenId = "tok-primary-1";
  tokens.set(primaryToken, {
    token: primaryToken,
    meta: {
      id: primaryTokenId,
      name: "primary",
      displayPrefix: primaryToken.slice(5, 11),
      scope: "write",
      projectSlug: null,
      envSlug: null,
      expiresAt: null,
      lastUsedAt: null,
      lastUsedIp: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      revokedAt: null,
      alerts: true,
      parentId: null,
    },
  });

  const state = { forceExportStatus: null as number | null };

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const u = new URL(req.url);
      const auth = req.headers.get("authorization") ?? "";
      const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      const tok = tokens.get(bearer);
      if (!tok || tok.meta.revokedAt) {
        if (u.pathname.endsWith("/export")) {
          const m = u.pathname.match(/^\/v1\/orgs\/([^/]+)\/projects\/([^/]+)\/envs\/([^/]+)\/export$/);
          if (m) {
            exportHits.push({
              org: decodeURIComponent(m[1] ?? ""),
              project: decodeURIComponent(m[2] ?? ""),
              env: decodeURIComponent(m[3] ?? ""),
              ifNoneMatch: req.headers.get("if-none-match"),
              status: 401,
            });
          }
        }
        return errorJson(401, "unauthenticated", "Invalid or revoked token.");
      }

      if (u.pathname === "/v1/me" && req.method === "GET") {
        const body: MeResponse = {
          user: { id: "user-1", email: "me@x.dev", name: "Me" },
          orgs: [{ id: "org-1", slug: orgSlug, name: "Personal", role: "owner" }],
          token: {
            id: tok.meta.id,
            name: tok.meta.name,
            scope: tok.meta.scope,
            projectSlug: tok.meta.projectSlug,
            envSlug: tok.meta.envSlug,
          },
          security: null,
        };
        return Response.json(body);
      }

      // Org routes
      const orgMatch = u.pathname.match(/^\/v1\/orgs\/([^/]+)(\/.*)?$/);
      if (!orgMatch) return errorJson(404, "not_found", "Not found.");
      const reqOrg = decodeURIComponent(orgMatch[1] ?? "");
      const rest = orgMatch[2] ?? "";
      if (reqOrg !== orgSlug) return errorJson(404, "not_found", "Org not found.");

      // Tokens
      if (rest === "/tokens" && req.method === "GET") {
        const body: TokensListResponse = { tokens: [...tokens.values()].map((t) => t.meta) };
        return Response.json(body);
      }
      if (rest === "/tokens" && req.method === "POST") {
        if (tok.meta.scope !== "write") return errorJson(403, "forbidden", "Forbidden.");
        const input = (await req.json()) as {
          name: string;
          scope: "read" | "write";
          project?: string;
          env?: string;
          expiresInDays?: number;
          expiresInHours?: number;
        };
        const raw = `hush_${randomBytes(32).toString("base64url")}`;
        const id = `tok-${tokens.size + 1}`;
        const hours = input.expiresInHours ?? (input.expiresInDays ?? 0) * 24;
        const meta: TokenMeta = {
          id,
          name: input.name,
          displayPrefix: raw.slice(5, 11),
          scope: input.scope,
          projectSlug: input.project ?? null,
          envSlug: input.env ?? null,
          expiresAt: hours ? new Date(Date.now() + hours * 3_600_000).toISOString() : null,
          lastUsedAt: null,
          lastUsedIp: null,
          createdAt: new Date().toISOString(),
          revokedAt: null,
          alerts: true,
          parentId: tok.meta.id,
        };
        tokens.set(raw, { token: raw, meta });
        const body: TokenCreateResponse = { token: raw, meta };
        return Response.json(body, { status: 201 });
      }
      const tokDel = rest.match(/^\/tokens\/([^/]+)$/);
      if (tokDel && req.method === "DELETE") {
        const targetId = decodeURIComponent(tokDel[1] ?? "");
        const found = [...tokens.values()].find((t) => t.meta.id === targetId);
        if (!found) return errorJson(404, "not_found", "Token not found.");
        found.meta.revokedAt = new Date().toISOString();
        revokedTokenIds.push(targetId);
        return new Response(null, { status: 204 });
      }

      // Projects list
      if (rest === "/projects" && req.method === "GET") {
        const body: ProjectsListResponse = {
          projects: [...projects.values()].map((p) => ({
            id: p.id,
            slug: p.slug,
            name: p.name,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            envCount: p.envs.size,
            secretCount: 0,
            missingCount: 0,
            envs: [...p.envs.values()].map((e) => ({
              slug: e.slug,
              name: e.name,
              position: e.position,
              secretCount: e.secrets.size,
              missingCount: 0,
            })),
          })),
        };
        return Response.json(body);
      }

      // Project detail
      const projOnly = rest.match(/^\/projects\/([^/]+)$/);
      if (projOnly && req.method === "GET") {
        const p = projects.get(decodeURIComponent(projOnly[1] ?? ""));
        if (!p) return errorJson(404, "not_found", "Project not found.");
        const body: ProjectDetailResponse = {
          project: {
            id: p.id,
            slug: p.slug,
            name: p.name,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            secretsUpdatedAt: "2026-01-01T00:00:00.000Z",
          },
          environments: [...p.envs.values()].map((e) => ({
            id: e.id,
            slug: e.slug,
            name: e.name,
            position: e.position,
            revision: e.revision,
          })),
          vercel: null,
        };
        return Response.json(body);
      }

      // Env routes
      const envMatch = rest.match(/^\/projects\/([^/]+)\/envs\/([^/]+)(\/.*)$/);
      if (!envMatch) return errorJson(404, "not_found", "Not found.");
      const pSlug = decodeURIComponent(envMatch[1] ?? "");
      const eSlug = decodeURIComponent(envMatch[2] ?? "");
      const sub = envMatch[3] ?? "";

      const project = projects.get(pSlug);
      const env = project?.envs.get(eSlug);
      if (!project || !env) {
        if (sub === "/export") {
          exportHits.push({
            org: reqOrg,
            project: pSlug,
            env: eSlug,
            ifNoneMatch: req.headers.get("if-none-match"),
            status: 404,
          });
        }
        return errorJson(404, "not_found", "Not found.");
      }

      if (sub === "/export" && req.method === "GET") {
        const ifNoneMatch = req.headers.get("if-none-match");
        if (state.forceExportStatus !== null) {
          exportHits.push({ org: reqOrg, project: pSlug, env: eSlug, ifNoneMatch, status: state.forceExportStatus });
          return errorJson(state.forceExportStatus, "internal", `Forced ${state.forceExportStatus}`);
        }
        const etag = `W/"${env.id}:${env.revision}"`;
        const headers = { ETag: etag, "Cache-Control": "private, no-store" };
        if (
          ifNoneMatch
            ?.split(",")
            .map((s) => s.trim())
            .includes(etag)
        ) {
          exportHits.push({ org: reqOrg, project: pSlug, env: eSlug, ifNoneMatch, status: 304 });
          return new Response(null, { status: 304, headers });
        }
        const flat: Record<string, string> = {};
        for (const k of [...env.secrets.keys()].sort()) {
          const entry = env.secrets.get(k);
          if (entry) flat[k] = entry.value;
        }
        exportHits.push({ org: reqOrg, project: pSlug, env: eSlug, ifNoneMatch, status: 200 });
        return Response.json(flat, { status: 200, headers });
      }

      if (sub === "/secrets" && req.method === "GET") {
        const body: SecretsListResponse = {
          revision: env.revision,
          secrets: [...env.secrets.entries()].map(([key, s]) => ({
            key,
            version: s.version,
            updatedAt: s.updatedAt,
            updatedBy: { type: "token", id: tok.meta.id, name: tok.meta.name },
          })),
          missing: [],
        };
        return Response.json(body);
      }

      if (sub === "/secrets/batch" && req.method === "POST") {
        if (tok.meta.scope !== "write") return errorJson(403, "forbidden", "Forbidden.");
        const input = (await req.json()) as { upsert?: Record<string, string>; delete?: string[] };
        const created: string[] = [];
        const updated: string[] = [];
        const deleted: string[] = [];
        const nowIso = new Date().toISOString();
        for (const [k, v] of Object.entries(input.upsert ?? {})) {
          const prev = env.secrets.get(k);
          if (prev) {
            env.secrets.set(k, { value: v, version: prev.version + 1, updatedAt: nowIso });
            updated.push(k);
          } else {
            env.secrets.set(k, { value: v, version: 1, updatedAt: nowIso });
            created.push(k);
          }
        }
        for (const k of input.delete ?? []) {
          if (env.secrets.delete(k)) deleted.push(k);
        }
        env.revision++;
        const body: SecretBatchResponse = { created, updated, deleted, revision: env.revision };
        return Response.json(body);
      }

      const keyMatch = sub.match(/^\/secrets\/([^/]+)$/);
      if (keyMatch) {
        const key = decodeURIComponent(keyMatch[1] ?? "");
        if (req.method === "GET") {
          const s = env.secrets.get(key);
          if (!s) return errorJson(404, "not_found", "Secret not found.");
          const body: SecretRevealResponse = {
            key,
            value: s.value,
            version: s.version,
            updatedAt: s.updatedAt,
            updatedBy: { type: "token", id: tok.meta.id, name: tok.meta.name },
          };
          return Response.json(body, { headers: { "Cache-Control": "private, no-store" } });
        }
        if (req.method === "PUT") {
          if (tok.meta.scope !== "write") return errorJson(403, "forbidden", "Forbidden.");
          const input = (await req.json()) as { value: string };
          const prev = env.secrets.get(key);
          const version = prev ? prev.version + 1 : 1;
          env.secrets.set(key, { value: input.value, version, updatedAt: new Date().toISOString() });
          env.revision++;
          const body: SecretWriteResponse = { key, version };
          return Response.json(body, { status: prev ? 200 : 201 });
        }
        if (req.method === "DELETE") {
          if (tok.meta.scope !== "write") return errorJson(403, "forbidden", "Forbidden.");
          if (!env.secrets.delete(key)) return errorJson(404, "not_found", "Secret not found.");
          env.revision++;
          return new Response(null, { status: 204 });
        }
      }

      return errorJson(404, "not_found", "Not found.");
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}`,
    server,
    orgSlug,
    token: primaryToken,
    tokenId: primaryTokenId,
    tokens,
    projects,
    exportHits,
    revokedTokenIds,
    get forceExportStatus() {
      return state.forceExportStatus;
    },
    set forceExportStatus(v: number | null) {
      state.forceExportStatus = v;
    },
    setSecret(projectSlug, envSlug, key, value) {
      const e = projects.get(projectSlug)?.envs.get(envSlug);
      if (!e) throw new Error(`missing ${projectSlug}/${envSlug}`);
      const prev = e.secrets.get(key);
      e.secrets.set(key, {
        value,
        version: prev ? prev.version + 1 : 1,
        updatedAt: new Date().toISOString(),
      });
      e.revision++;
    },
    deleteEnv(projectSlug, envSlug) {
      projects.get(projectSlug)?.envs.delete(envSlug);
    },
    revokeToken(tokStr) {
      const t = tokens.get(tokStr);
      if (t) t.meta.revokedAt = new Date().toISOString();
    },
    stop() {
      server.stop(true);
    },
  };
}

export async function execCli(
  args: string[],
  opts: { cwd: string; env: Record<string, string | undefined>; stdin?: string },
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const cleanEnv: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    NODE_ENV: "test",
    HUSH_NO_BROWSER: "1",
  };
  for (const [k, v] of Object.entries(opts.env)) {
    if (v !== undefined) cleanEnv[k] = v;
  }
  const proc = Bun.spawn([...HUSH, ...args], {
    cwd: opts.cwd,
    env: cleanEnv,
    stdin: opts.stdin !== undefined ? "pipe" : "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  if (opts.stdin !== undefined && proc.stdin) {
    proc.stdin.write(opts.stdin);
    proc.stdin.end();
  }
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, exitCode };
}
