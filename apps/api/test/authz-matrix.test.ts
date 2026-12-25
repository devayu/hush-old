import { describe, expect, test } from "bun:test";
import type { SecretsListResponse } from "@hush/shared";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { createApiToken } from "../src/auth/api-token";
import { authenticate } from "../src/auth/principal";
import { verifyWebSession } from "../src/auth/web-session";
import type { AppEnv } from "../src/context";
import { orgs, projects } from "../src/db/schema";
import { errorResponse, HttpError } from "../src/errors";
import { clientIp } from "../src/middleware/clientIp";
import { requestId } from "../src/middleware/requestId";
import { resolveEnv, resolveOrg, resolveProject } from "../src/middleware/resolve";
import { createProject } from "../src/services/projects";
import { upsertSecrets } from "../src/services/secrets";
import { VERCEL } from "./fake-vercel";
import { makeTestApp, proxyHeaders, seedUser } from "./helpers";

function fillPath(
  path: string,
  params: { org: string; project: string; env: string; key: string; id: string },
): string {
  return path
    .replaceAll(":org", params.org)
    .replaceAll(":project", params.project)
    .replaceAll(":env", params.env)
    .replaceAll(":key", params.key)
    .replaceAll(":id", params.id);
}

describe("authz matrix over app.routes", () => {
  test("every route except the public ones -> 401 with no auth, 404 cross-org", async () => {
    const t = makeTestApp({ config: { signupMode: "open", vercel: VERCEL } });
    const alice = await seedUser(t, "alice@a.dev");
    const bob = await seedUser(t, "bob@b.dev");

    const bobProj = createProject(t.db, {
      orgId: bob.orgId,
      slug: "secret-proj",
      name: "Secret",
      createdBy: bob.userId,
    });
    upsertSecrets(
      t.db,
      t.config.masterKeys,
      { orgId: bob.orgId, projectId: bobProj.projectId, environmentId: bobProj.environments.dev as string },
      { API_KEY: "bob-secret" },
      { type: "user", id: bob.userId, name: "bob@b.dev" },
    );

    const seen = new Set<string>();
    const protectedRoutes: { method: string; path: string }[] = [];
    for (const r of t.app.routes) {
      if (r.method === "ALL" || r.path.endsWith("/*")) continue;
      if (
        r.path === "/healthz" ||
        r.path === "/auth-config" ||
        r.path === "/vercel/webhook" ||
        r.path === "/cli-login" ||
        r.path === "/cli-login/:id/poll" ||
        r.path.startsWith("/key-requests/") ||
        r.path.startsWith("/api/auth/")
      )
        continue;
      const key = `${r.method} ${r.path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      protectedRoutes.push({ method: r.method, path: r.path });
    }

    expect(protectedRoutes.length).toBeGreaterThan(0);
    expect(protectedRoutes.some((r) => r.path.includes(":org"))).toBe(true);

    const bobParams = {
      org: bob.orgSlug,
      project: "secret-proj",
      env: "dev",
      key: "API_KEY",
      id: bob.tokenId,
    };

    for (const route of protectedRoutes) {
      const url = fillPath(route.path, bobParams);
      const hasBody = route.method === "POST" || route.method === "PUT" || route.method === "PATCH";
      const body = hasBody ? JSON.stringify({}) : undefined;

      // 1. No auth -> 401
      const noAuth = await t.app.request(url, {
        method: route.method,
        headers: hasBody ? { "content-type": "application/json" } : {},
        body,
      });
      expect(noAuth.status).toBe(401);

      // 2. Org-A principal (both session and token) on Org-B resources -> 404 (never 403 or 200)
      if (route.path.includes(":org")) {
        const crossSession = await t.app.request(url, {
          method: route.method,
          headers: proxyHeaders({ cookie: alice.cookie }),
          body,
        });
        expect(crossSession.status).toBe(404);

        const crossToken = await t.app.request(url, {
          method: route.method,
          headers: {
            authorization: `Bearer ${alice.token}`,
            ...(hasBody ? { "content-type": "application/json" } : {}),
          },
          body,
        });
        expect(crossToken.status).toBe(404);
      }
    }
  });

  test("resolveOrg / resolveProject / resolveEnv return 404 on soft-deleted org or project", async () => {
    const t = makeTestApp({ config: { signupMode: "open" } });
    const alice = await seedUser(t, "alice@a.dev");
    const p = createProject(t.db, { orgId: alice.orgId, slug: "app1", name: "App 1", createdBy: alice.userId });

    // Mount a small test route using resolveOrg + resolveProject + resolveEnv directly.
    const mini = new Hono<AppEnv>();
    mini.use(requestId);
    mini.use(clientIp(t.config.proxySecret));
    mini.use(authenticate(t.db, (c) => verifyWebSession(c, t.auth, t.db)));
    mini.use("/orgs/:org/*", resolveOrg(t.db));
    mini.use("/orgs/:org/projects/:project/*", resolveProject(t.db));
    mini.use("/orgs/:org/projects/:project/envs/:env", resolveEnv(t.db));
    mini.get("/orgs/:org/projects/:project/envs/:env", (c) => c.json({ env: c.get("environment").slug }));
    mini.onError((err, c) =>
      err instanceof HttpError
        ? errorResponse(c, err.status, err.code, err.message)
        : errorResponse(c, 500, "internal", "err"),
    );

    const path = `/orgs/${alice.orgSlug}/projects/app1/envs/dev`;
    const authHeaders = { authorization: `Bearer ${alice.token}` };
    expect((await mini.request(path, { headers: authHeaders })).status).toBe(200);

    // Soft-deleted project -> 404
    t.db.update(projects).set({ deletedAt: new Date() }).where(eq(projects.id, p.projectId)).run();
    expect((await mini.request(path, { headers: authHeaders })).status).toBe(404);

    // Restore project, soft-delete org -> 404
    t.db.update(projects).set({ deletedAt: null }).where(eq(projects.id, p.projectId)).run();
    t.db.update(orgs).set({ deletedAt: new Date() }).where(eq(orgs.id, alice.orgId)).run();
    expect((await mini.request(path, { headers: authHeaders })).status).toBe(404);
  });

  test("E/secrets.missing: env-restricted token gets [] on its own env; session and unrestricted token get the union list", async () => {
    const t = makeTestApp({ config: { signupMode: "open" } });
    const alice = await seedUser(t, "alice@a.dev");
    const p = createProject(t.db, { orgId: alice.orgId, slug: "app2", name: "App 2", createdBy: alice.userId });
    const actor = { type: "user" as const, id: alice.userId, name: "alice@a.dev" };
    const ref = (env: string) => ({
      orgId: alice.orgId,
      projectId: p.projectId,
      environmentId: p.environments[env] as string,
    });
    upsertSecrets(t.db, t.config.masterKeys, ref("dev"), { SHARED: "1" }, actor);
    upsertSecrets(t.db, t.config.masterKeys, ref("staging"), { SHARED: "1", STAGING_ONLY_NAME: "2" }, actor);

    const devOnly = createApiToken(t.db, {
      orgId: alice.orgId,
      userId: alice.userId,
      name: "dev-only",
      scope: "read",
      projectId: p.projectId,
      environmentId: p.environments.dev as string,
    }).token;
    const projectOnly = createApiToken(t.db, {
      orgId: alice.orgId,
      userId: alice.userId,
      name: "project-only",
      scope: "read",
      projectId: p.projectId,
    }).token;

    const url = `/v1/orgs/${alice.orgSlug}/projects/app2/envs/dev/secrets`;
    const list = async (headers: Record<string, string>) => {
      const res = await t.app.request(url, { headers });
      expect(res.status).toBe(200);
      return (await res.json()) as SecretsListResponse;
    };

    const restricted = await list({ authorization: `Bearer ${devOnly}` });
    expect(restricted.secrets.map((s) => s.key)).toEqual(["SHARED"]);
    expect(restricted.missing).toEqual([]);
    expect(JSON.stringify(restricted)).not.toContain("STAGING_ONLY_NAME");

    expect((await list({ authorization: `Bearer ${projectOnly}` })).missing).toEqual(["STAGING_ONLY_NAME"]);
    expect((await list(proxyHeaders({ cookie: alice.cookie }))).missing).toEqual(["STAGING_ONLY_NAME"]);
  });
});
