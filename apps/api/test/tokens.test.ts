import { describe, expect, test } from "bun:test";
import type { TokenCreateResponse, TokensListResponse } from "@hush/shared";
import { and, eq } from "drizzle-orm";
import { createApiToken, hashToken } from "../src/auth/api-token";
import { apiTokens, auditLog, orgMembers } from "../src/db/schema";
import { createLogger } from "../src/log";
import { createProject } from "../src/services/projects";
import { upsertSecrets } from "../src/services/secrets";
import { makeTestApp, proxyHeaders, seedUser, TEST_PASSWORD } from "./helpers";

function totalChanges(db: ReturnType<typeof makeTestApp>["db"]): number {
  const row = db.$client.query<{ n: number }, []>("SELECT total_changes() AS n").get();
  return row?.n ?? 0;
}

describe("token management API & policy enforcement", () => {
  test("POST /tokens creates sha256-hashed token shown once; GET /tokens shows prefix only and never leaks token or hash", async () => {
    const logLines: string[] = [];
    const log = createLogger("debug", (line) => logLines.push(line));
    const t = makeTestApp({ log });
    const owner = await seedUser(t, "owner@x.dev");
    const proj = createProject(t.db, { orgId: owner.orgId, slug: "demo", name: "Demo", createdBy: owner.userId });

    // Create an unrestricted write token via session
    const createRes = await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
      method: "POST",
      headers: proxyHeaders({ cookie: owner.cookie }),
      body: JSON.stringify({
        name: "ci-prod-ro",
        scope: "read",
        project: "demo",
        env: "prod",
        expiresInDays: 30,
        password: TEST_PASSWORD,
      }),
    });
    expect(createRes.status).toBe(201);
    expect(createRes.headers.get("cache-control")).toBe("private, no-store");
    const created = (await createRes.json()) as TokenCreateResponse;
    expect(created.token).toMatch(/^hush_[A-Za-z0-9_-]{43}$/);
    expect(created.meta).toMatchObject({
      name: "ci-prod-ro",
      displayPrefix: created.token.slice(5, 11),
      scope: "read",
      projectSlug: "demo",
      envSlug: "prod",
      lastUsedAt: null,
      lastUsedIp: null,
      revokedAt: null,
    });
    expect(created.meta.expiresAt).toBeTruthy();
    const expMs = Date.parse(created.meta.expiresAt as string) - Date.parse(created.meta.createdAt);
    expect(expMs).toBeGreaterThan(29 * 86_400_000);
    expect(expMs).toBeLessThan(31 * 86_400_000);

    // DB stores sha256 hex hash only, never plaintext token
    const dbRow = t.db.select().from(apiTokens).where(eq(apiTokens.id, created.meta.id)).get();
    expect(dbRow).toBeDefined();
    expect(dbRow?.tokenHash).toBe(hashToken(created.token));
    expect(dbRow?.projectId).toBe(proj.projectId);
    expect(dbRow?.environmentId).toBe(proj.environments.prod as string);

    // List returns prefix only; never contains plaintext token or hash
    const listRes = await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
      headers: proxyHeaders({ cookie: owner.cookie }),
    });
    expect(listRes.status).toBe(200);
    const listText = await listRes.text();
    expect(listText).not.toContain(created.token);
    expect(listText).not.toContain(dbRow?.tokenHash ?? "");
    const listBody = JSON.parse(listText) as TokensListResponse;
    const listed = listBody.tokens.find((tok) => tok.id === created.meta.id);
    expect(listed).toEqual(created.meta);
    expect(Object.keys(listed as Record<string, unknown>).sort()).toEqual([
      "alerts",
      "createdAt",
      "displayPrefix",
      "envSlug",
      "expiresAt",
      "id",
      "lastUsedAt",
      "lastUsedIp",
      "name",
      "parentId",
      "projectSlug",
      "revokedAt",
      "scope",
    ]);

    // Logs and audit rows contain neither raw token nor its hash
    const combinedLogs = logLines.join("\n");
    expect(combinedLogs).not.toContain(created.token);
    expect(combinedLogs).not.toContain(dbRow?.tokenHash ?? "");

    const auditRows = t.db.select().from(auditLog).where(eq(auditLog.action, "token.create")).all();
    expect(auditRows).toHaveLength(1);
    const auditDump = JSON.stringify(auditRows);
    expect(auditDump).not.toContain(created.token);
    expect(auditDump).not.toContain(dbRow?.tokenHash ?? "");
  });

  test("validation rejects env without project (400), nonexistent project/env (404), bad expiry/name (400)", async () => {
    const t = makeTestApp();
    const owner = await seedUser(t, "owner@x.dev");
    createProject(t.db, { orgId: owner.orgId, slug: "demo", name: "Demo", createdBy: owner.userId });

    const envNoProj = await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
      method: "POST",
      headers: proxyHeaders({ cookie: owner.cookie }),
      body: JSON.stringify({ name: "bad", scope: "read", env: "dev" }),
    });
    expect(envNoProj.status).toBe(400);

    const badProj = await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
      method: "POST",
      headers: proxyHeaders({ cookie: owner.cookie }),
      body: JSON.stringify({ name: "bad", scope: "read", project: "missing" }),
    });
    expect(badProj.status).toBe(404);

    const badEnv = await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
      method: "POST",
      headers: proxyHeaders({ cookie: owner.cookie }),
      body: JSON.stringify({ name: "bad", scope: "read", project: "demo", env: "missing" }),
    });
    expect(badEnv.status).toBe(404);

    const hours = (body: Record<string, unknown>) =>
      t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
        method: "POST",
        headers: proxyHeaders({ cookie: owner.cookie }),
        body: JSON.stringify({ name: "short", scope: "read", password: TEST_PASSWORD, ...body }),
      });
    // Clients send days too, for an API that does not know hours. Hours win.
    const oneHour = await hours({ expiresInHours: 1, expiresInDays: 1 });
    expect(oneHour.status).toBe(201);
    const { meta: short } = (await oneHour.json()) as TokenCreateResponse;
    expect(Math.abs(Date.parse(short.expiresAt as string) - Date.parse(short.createdAt) - 3_600_000)).toBeLessThan(
      5_000,
    );
    for (const expiresInHours of [0, 1.5, 169]) expect((await hours({ expiresInHours })).status).toBe(400);

    const zeroDays = await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
      method: "POST",
      headers: proxyHeaders({ cookie: owner.cookie }),
      body: JSON.stringify({ name: "bad", scope: "read", expiresInDays: 0 }),
    });
    expect(zeroDays.status).toBe(400);

    const emptyName = await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
      method: "POST",
      headers: proxyHeaders({ cookie: owner.cookie }),
      body: JSON.stringify({ name: "   ", scope: "read" }),
    });
    expect(emptyName.status).toBe(400);
  });

  test("policy enforcement over HTTP: read PUT -> 403, project/env mismatch -> 404, restricted cannot create projects or tokens, no broader scope minting", async () => {
    const t = makeTestApp();
    const owner = await seedUser(t, "owner@x.dev");
    const alpha = createProject(t.db, { orgId: owner.orgId, slug: "alpha", name: "Alpha", createdBy: owner.userId });
    const beta = createProject(t.db, { orgId: owner.orgId, slug: "beta", name: "Beta", createdBy: owner.userId });

    upsertSecrets(
      t.db,
      t.config.masterKeys,
      { orgId: owner.orgId, projectId: alpha.projectId, environmentId: alpha.environments.dev as string },
      { FOO: "alpha-dev" },
      { type: "user", id: owner.userId, name: "owner@x.dev" },
    );
    upsertSecrets(
      t.db,
      t.config.masterKeys,
      { orgId: owner.orgId, projectId: alpha.projectId, environmentId: alpha.environments.prod as string },
      { FOO: "alpha-prod" },
      { type: "user", id: owner.userId, name: "owner@x.dev" },
    );
    upsertSecrets(
      t.db,
      t.config.masterKeys,
      { orgId: owner.orgId, projectId: beta.projectId, environmentId: beta.environments.dev as string },
      { FOO: "beta-dev" },
      { type: "user", id: owner.userId, name: "owner@x.dev" },
    );

    const mint = async (body: Record<string, unknown>, bearer = owner.token): Promise<TokenCreateResponse> => {
      const r = await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
        method: "POST",
        headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(r.status).toBe(201);
      return (await r.json()) as TokenCreateResponse;
    };

    const readTok = await mint({ name: "ro-all", scope: "read" });
    const projWriteTok = await mint({ name: "alpha-rw", scope: "write", project: "alpha" });
    const envWriteTok = await mint({ name: "alpha-dev-rw", scope: "write", project: "alpha", env: "dev" });

    // 1. Read token: GET reveal/export -> 200, PUT -> 403
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs/dev/secrets/FOO`, {
          headers: { authorization: `Bearer ${readTok.token}` },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs/dev/secrets/FOO`, {
          method: "PUT",
          headers: { authorization: `Bearer ${readTok.token}`, "content-type": "application/json" },
          body: JSON.stringify({ value: "nope" }),
        })
      ).status,
    ).toBe(403);

    // 2. Read token cannot mint broader scope (or any token) -> 403
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
          method: "POST",
          headers: { authorization: `Bearer ${readTok.token}`, "content-type": "application/json" },
          body: JSON.stringify({ name: "escalated", scope: "write" }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
          method: "POST",
          headers: { authorization: `Bearer ${readTok.token}`, "content-type": "application/json" },
          body: JSON.stringify({ name: "sub-ro", scope: "read" }),
        })
      ).status,
    ).toBe(403);

    // 3. Project-restricted token on another project -> 404; on own project -> 200
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/beta`, {
          headers: { authorization: `Bearer ${projWriteTok.token}` },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/beta/envs/dev/export`, {
          headers: { authorization: `Bearer ${projWriteTok.token}` },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/beta/envs/dev/secrets/FOO`, {
          method: "PUT",
          headers: { authorization: `Bearer ${projWriteTok.token}`, "content-type": "application/json" },
          body: JSON.stringify({ value: "cross-proj" }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs/dev/secrets/BAR`, {
          method: "PUT",
          headers: { authorization: `Bearer ${projWriteTok.token}`, "content-type": "application/json" },
          body: JSON.stringify({ value: "ok" }),
        })
      ).status,
    ).toBe(201);

    // 4. Env-restricted token on another env -> 404; on own env -> 200
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs/prod/export`, {
          headers: { authorization: `Bearer ${envWriteTok.token}` },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs/prod/secrets/FOO`, {
          method: "PUT",
          headers: { authorization: `Bearer ${envWriteTok.token}`, "content-type": "application/json" },
          body: JSON.stringify({ value: "cross-env" }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs/dev/export`, {
          headers: { authorization: `Bearer ${envWriteTok.token}` },
        })
      ).status,
    ).toBe(200);

    // 5. Restricted tokens cannot create projects or tokens (or list tokens)
    for (const tok of [projWriteTok.token, envWriteTok.token]) {
      expect(
        (
          await t.app.request(`/v1/orgs/${owner.orgSlug}/projects`, {
            method: "POST",
            headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
            body: JSON.stringify({ slug: "gamma", name: "Gamma" }),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
            method: "POST",
            headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
            body: JSON.stringify({ name: "mint-try", scope: "read", project: "alpha", env: "dev" }),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
            headers: { authorization: `Bearer ${tok}` },
          })
        ).status,
      ).toBe(403);
    }
  });

  test("self-revoke allowed (even for read/env-restricted token), revoked -> 401, cross-org revoke -> 404, viewer cannot manage", async () => {
    const t = makeTestApp({ config: { signupMode: "open" } });
    const alice = await seedUser(t, "alice@a.dev");
    const bob = await seedUser(t, "bob@b.dev");
    createProject(t.db, { orgId: alice.orgId, slug: "demo", name: "Demo", createdBy: alice.userId });

    // Mint a read-only env-restricted token for Alice
    const mintRes = await t.app.request(`/v1/orgs/${alice.orgSlug}/tokens`, {
      method: "POST",
      headers: proxyHeaders({ cookie: alice.cookie }),
      body: JSON.stringify({ name: "ro-dev", scope: "read", project: "demo", env: "dev", password: TEST_PASSWORD }),
    });
    expect(mintRes.status).toBe(201);
    const ro = (await mintRes.json()) as TokenCreateResponse;

    // Restricted read token cannot revoke another token (Alice's primary token) -> 403
    expect(
      (
        await t.app.request(`/v1/orgs/${alice.orgSlug}/tokens/${alice.tokenId}`, {
          method: "DELETE",
          headers: { authorization: `Bearer ${ro.token}` },
        })
      ).status,
    ).toBe(403);

    // Self-revoke IS allowed -> 204
    const selfRev = await t.app.request(`/v1/orgs/${alice.orgSlug}/tokens/${ro.meta.id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${ro.token}` },
    });
    expect(selfRev.status).toBe(204);

    // Revoked token immediately gets 401
    expect(
      (
        await t.app.request("/v1/me", {
          headers: { authorization: `Bearer ${ro.token}` },
        })
      ).status,
    ).toBe(401);

    // Revoked token appears in list with revokedAt set
    const listBody = (await (
      await t.app.request(`/v1/orgs/${alice.orgSlug}/tokens`, {
        headers: proxyHeaders({ cookie: alice.cookie }),
      })
    ).json()) as TokensListResponse;
    const revMeta = listBody.tokens.find((tok) => tok.id === ro.meta.id);
    expect(revMeta?.revokedAt).toBeTruthy();

    // Idempotent second delete via owner returns 204 and writes no duplicate token.revoke audit row
    const secondRev = await t.app.request(`/v1/orgs/${alice.orgSlug}/tokens/${ro.meta.id}`, {
      method: "DELETE",
      headers: proxyHeaders({ cookie: alice.cookie }),
    });
    expect(secondRev.status).toBe(204);
    const revokeRows = t.db.select().from(auditLog).where(eq(auditLog.action, "token.revoke")).all();
    expect(revokeRows).toHaveLength(1);

    // Cross-org: Alice trying to delete Bob's token under Bob's org OR under Alice's org -> 404
    expect(
      (
        await t.app.request(`/v1/orgs/${bob.orgSlug}/tokens/${bob.tokenId}`, {
          method: "DELETE",
          headers: proxyHeaders({ cookie: alice.cookie }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await t.app.request(`/v1/orgs/${alice.orgSlug}/tokens/${bob.tokenId}`, {
          method: "DELETE",
          headers: proxyHeaders({ cookie: alice.cookie }),
        })
      ).status,
    ).toBe(404);

    // Nonexistent token id -> 404
    expect(
      (
        await t.app.request(`/v1/orgs/${alice.orgSlug}/tokens/nonexistent-id`, {
          method: "DELETE",
          headers: proxyHeaders({ cookie: alice.cookie }),
        })
      ).status,
    ).toBe(404);

    // Viewer role in org can list tokens (200) but cannot create or revoke (403)
    t.db
      .insert(orgMembers)
      .values({ orgId: alice.orgId, userId: bob.userId, role: "viewer", createdAt: new Date() })
      .run();
    expect(
      (
        await t.app.request(`/v1/orgs/${alice.orgSlug}/tokens`, {
          headers: proxyHeaders({ cookie: bob.cookie }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await t.app.request(`/v1/orgs/${alice.orgSlug}/tokens`, {
          method: "POST",
          headers: proxyHeaders({ cookie: bob.cookie }),
          body: JSON.stringify({ name: "v", scope: "read" }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await t.app.request(`/v1/orgs/${alice.orgSlug}/tokens/${alice.tokenId}`, {
          method: "DELETE",
          headers: proxyHeaders({ cookie: bob.cookie }),
        })
      ).status,
    ).toBe(403);
    // Clean up membership just for clarity
    t.db
      .delete(orgMembers)
      .where(and(eq(orgMembers.orgId, alice.orgId), eq(orgMembers.userId, bob.userId)))
      .run();
  });

  test("list includes lastUsedAt and lastUsedIp, and two uses within 60 s cause one DB write", async () => {
    const t = makeTestApp();
    const owner = await seedUser(t, "owner@x.dev");

    const created = (await (
      await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
        method: "POST",
        headers: proxyHeaders({ cookie: owner.cookie }),
        body: JSON.stringify({ name: "tracked", scope: "read", password: TEST_PASSWORD }),
      })
    ).json()) as TokenCreateResponse;

    // Before first use: both null
    const list0 = (await (
      await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
        headers: proxyHeaders({ cookie: owner.cookie }),
      })
    ).json()) as TokensListResponse;
    expect(list0.tokens.find((tok) => tok.id === created.meta.id)).toMatchObject({
      lastUsedAt: null,
      lastUsedIp: null,
    });

    // First use -> exactly 1 DB write
    const changesBefore1 = totalChanges(t.db);
    const use1 = await t.app.request("/v1/me", {
      headers: proxyHeaders({ "x-hush-client-ip": "198.51.100.10", authorization: `Bearer ${created.token}` }),
    });
    expect(use1.status).toBe(200);
    expect(totalChanges(t.db) - changesBefore1).toBe(1);

    const list1 = (await (
      await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
        headers: proxyHeaders({ cookie: owner.cookie }),
      })
    ).json()) as TokensListResponse;
    const after1 = list1.tokens.find((tok) => tok.id === created.meta.id);
    expect(after1?.lastUsedAt).toBeTruthy();
    expect(after1?.lastUsedIp).toBe("198.51.100.10");

    // Second use within 60 s (even from a different IP) -> 0 DB writes, values unchanged
    await Bun.sleep(10);
    const changesBefore2 = totalChanges(t.db);
    const use2 = await t.app.request("/v1/me", {
      headers: proxyHeaders({ "x-hush-client-ip": "198.51.100.20", authorization: `Bearer ${created.token}` }),
    });
    expect(use2.status).toBe(200);
    expect(totalChanges(t.db) - changesBefore2).toBe(0);

    const list2 = (await (
      await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
        headers: proxyHeaders({ cookie: owner.cookie }),
      })
    ).json()) as TokensListResponse;
    const after2 = list2.tokens.find((tok) => tok.id === created.meta.id);
    expect(after2?.lastUsedAt).toBe(after1?.lastUsedAt);
    expect(after2?.lastUsedIp).toBe("198.51.100.10");

    // Push last_used_at back by 61 s -> third use performs 1 DB write and updates both fields
    const oldTs = new Date(Date.now() - 61_000);
    t.db.update(apiTokens).set({ lastUsedAt: oldTs }).where(eq(apiTokens.id, created.meta.id)).run();
    const changesBefore3 = totalChanges(t.db);
    const use3 = await t.app.request("/v1/me", {
      headers: proxyHeaders({ "x-hush-client-ip": "198.51.100.20", authorization: `Bearer ${created.token}` }),
    });
    expect(use3.status).toBe(200);
    expect(totalChanges(t.db) - changesBefore3).toBe(1);

    const list3 = (await (
      await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
        headers: proxyHeaders({ cookie: owner.cookie }),
      })
    ).json()) as TokensListResponse;
    const after3 = list3.tokens.find((tok) => tok.id === created.meta.id);
    expect(Date.parse(after3?.lastUsedAt as string)).toBeGreaterThan(oldTs.getTime());
    expect(after3?.lastUsedIp).toBe("198.51.100.20");
  });
});

describe("a session alone cannot mint a token", () => {
  const mint = (t: ReturnType<typeof makeTestApp>, org: string, headers: Record<string, string>, extra = {}) =>
    t.app.request(`/v1/orgs/${org}/tokens`, {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "x", scope: "write", ...extra }),
    });
  const code = async (r: Response) => ((await r.json()) as { error: { code: string } }).error.code;

  test("missing -> 400, wrong -> 403 invalid_password, right -> 201, bearer token needs none", async () => {
    const t = makeTestApp();
    const u = await seedUser(t, "me@x.dev");
    const cookie = () => proxyHeaders({ cookie: u.cookie });
    const missing = await mint(t, u.orgSlug, cookie());
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { error: { details: unknown } }).error.details).toEqual([
      { path: "password", message: "Enter your password." },
    ]);
    const wrong = await mint(t, u.orgSlug, cookie(), { password: "not-my-password" });
    expect(wrong.status).toBe(403);
    expect(await code(wrong)).toBe("invalid_password");
    expect(t.db.select().from(apiTokens).all()).toHaveLength(1);

    expect((await mint(t, u.orgSlug, cookie(), { password: TEST_PASSWORD })).status).toBe(201);
    const bearer = { authorization: `Bearer ${u.token}`, "content-type": "application/json" };
    expect((await mint(t, u.orgSlug, bearer)).status).toBe(201);
  });

  test("6th guess in a minute -> 429, even with the right password; other users unaffected", async () => {
    const t = makeTestApp({ config: { signupMode: "open" } });
    const u = await seedUser(t, "me@x.dev");
    const other = await seedUser(t, "other@x.dev");
    for (let i = 0; i < 5; i++) {
      const r = await mint(t, u.orgSlug, proxyHeaders({ cookie: u.cookie }), { password: `guess-${i}` });
      expect(r.status).toBe(403);
    }
    const sixth = await mint(t, u.orgSlug, proxyHeaders({ cookie: u.cookie }), { password: TEST_PASSWORD });
    expect(sixth.status).toBe(429);
    const ok = await mint(t, other.orgSlug, proxyHeaders({ cookie: other.cookie }), { password: TEST_PASSWORD });
    expect(ok.status).toBe(201);
  });

  test("DELETE /v1/me/tokens revokes only the caller's tokens, audits each, and refuses tokens", async () => {
    const t = makeTestApp({ config: { signupMode: "open" } });
    const u = await seedUser(t, "me@x.dev");
    const other = await seedUser(t, "other@x.dev");
    await mint(t, u.orgSlug, proxyHeaders({ cookie: u.cookie }), { password: TEST_PASSWORD });

    const byToken = await t.app.request("/v1/me/tokens", {
      method: "DELETE",
      headers: { authorization: `Bearer ${u.token}` },
    });
    expect(byToken.status).toBe(403);

    const del = () => t.app.request("/v1/me/tokens", { method: "DELETE", headers: proxyHeaders({ cookie: u.cookie }) });
    expect(await (await del()).json()).toEqual({ revoked: 2 });
    expect(await (await del()).json()).toEqual({ revoked: 0 });
    const status = async (tok: string) =>
      (await t.app.request("/v1/me", { headers: { authorization: `Bearer ${tok}` } })).status;
    expect(await status(u.token)).toBe(401);
    expect(await status(other.token)).toBe(200);
    const rows = t.db.select().from(auditLog).where(eq(auditLog.action, "token.revoke")).all();
    expect(rows.map((r) => r.orgId)).toEqual([u.orgId, u.orgId]);
  });
});

test("a restricted write token cannot delete its environment or project; an unrestricted one can", async () => {
  const t = makeTestApp();
  const u = await seedUser(t, "me@x.dev");
  const proj = createProject(t.db, { orgId: u.orgId, slug: "demo", name: "Demo", createdBy: u.userId });
  const base = `/v1/orgs/${u.orgSlug}/projects/demo`;
  const del = async (path: string, token: string) =>
    (await t.app.request(path, { method: "DELETE", headers: { authorization: `Bearer ${token}` } })).status;
  const common = { orgId: u.orgId, userId: u.userId, name: "ci", scope: "write" as const, projectId: proj.projectId };
  const envTok = createApiToken(t.db, { ...common, environmentId: proj.environments.dev });
  const projTok = createApiToken(t.db, common);
  expect(await del(`${base}/envs/dev?force=true`, envTok.token)).toBe(403);
  expect(await del(`${base}/envs/dev?force=true`, projTok.token)).toBe(403);
  expect(await del(base, projTok.token)).toBe(403);
  expect(await del(`${base}/envs/dev?force=true`, u.token)).toBe(204);
  expect(await del(base, u.token)).toBe(204);
});

test("a token made by a token never outlives it, and goes when the owner revokes the first one", async () => {
  const t = makeTestApp();
  const me = await seedUser(t, "me@x.dev");
  const base = `/v1/orgs/${me.orgSlug}/tokens`;
  const as = (auth: Record<string, string>, method: string, path: string, body?: object) =>
    t.app.request(path, {
      method,
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const make = async (from: string, more: object = {}) => {
    const res = await as(bearer(from), "POST", base, { name: "child", scope: "write", ...more });
    expect(res.status).toBe(201);
    return (await res.json()) as TokenCreateResponse;
  };
  const alive = async (token: string) => (await as(bearer(token), "GET", "/v1/me")).status === 200;

  const expiresAt = new Date(Date.now() + 3_600_000);
  const hour = createApiToken(t.db, { orgId: me.orgId, userId: me.userId, name: "hour", scope: "write", expiresAt });
  const forever = await make(hour.token);
  const year = await make(hour.token, { expiresInDays: 365 });
  const minutes = createApiToken(t.db, { orgId: me.orgId, userId: me.userId, name: "x", scope: "write" });
  for (const child of [forever, year]) {
    expect(Math.abs(Date.parse(child.meta.expiresAt ?? "") - expiresAt.getTime())).toBeLessThan(1000);
    expect(child.meta.parentId).toBe(hour.id);
  }
  const grandchild = await make(forever.token);

  // Signing out of a computer leaves the tokens it made for other things.
  expect((await as(bearer(forever.token), "DELETE", `${base}/${forever.meta.id}`)).status).toBe(204);
  expect(await alive(grandchild.token)).toBe(true);

  const session = proxyHeaders({ cookie: me.cookie });
  expect((await as(session, "DELETE", `${base}/${hour.id}`)).status).toBe(204);
  for (const gone of [hour.token, year.token, grandchild.token]) expect(await alive(gone)).toBe(false);
  expect(await alive(minutes.token)).toBe(true);
  const revoked = t.db.select().from(auditLog).where(eq(auditLog.action, "token.revoke")).all();
  expect(revoked.map((r) => r.target).sort()).toEqual(
    [forever.meta.id, hour.id, year.meta.id, grandchild.meta.id].sort(),
  );
});

test("names can't carry characters that hide a line in a terminal", async () => {
  const t = makeTestApp();
  const me = await seedUser(t, "me@x.dev");
  for (const name of ["ci\u001b[1A\u001b[2K", "a\nb", "a\u202eb"]) {
    const res = await t.app.request(`/v1/orgs/${me.orgSlug}/tokens`, {
      method: "POST",
      headers: { authorization: `Bearer ${me.token}` },
      body: JSON.stringify({ name, scope: "read" }),
    });
    expect(res.status).toBe(400);
  }
});
