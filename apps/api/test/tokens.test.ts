import { describe, expect, test } from "bun:test";
import type { TokenCreateResponse, TokensListResponse } from "@quickie/shared";
import { and, eq } from "drizzle-orm";
import { hashToken } from "../src/auth/api-token";
import { apiTokens, auditLog, orgMembers } from "../src/db/schema";
import { createLogger } from "../src/log";
import { createProject } from "../src/services/projects";
import { upsertSecrets } from "../src/services/secrets";
import { makeTestApp, proxyHeaders, seedUser } from "./helpers";

function totalChanges(db: ReturnType<typeof makeTestApp>["db"]): number {
  const row = db.$client.query<{ n: number }, []>("SELECT total_changes() AS n").get();
  return row?.n ?? 0;
}

describe("token management API & policy enforcement (M4)", () => {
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
      }),
    });
    expect(createRes.status).toBe(201);
    expect(createRes.headers.get("cache-control")).toBe("private, no-store");
    const created = (await createRes.json()) as TokenCreateResponse;
    expect(created.token).toMatch(/^qkt_[A-Za-z0-9_-]{43}$/);
    expect(created.meta).toMatchObject({
      name: "ci-prod-ro",
      displayPrefix: created.token.slice(4, 10),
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
      "createdAt",
      "displayPrefix",
      "envSlug",
      "expiresAt",
      "id",
      "lastUsedAt",
      "lastUsedIp",
      "name",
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
      body: JSON.stringify({ name: "ro-dev", scope: "read", project: "demo", env: "dev" }),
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
        body: JSON.stringify({ name: "tracked", scope: "read" }),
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
      headers: proxyHeaders({ "x-quickie-client-ip": "198.51.100.10", authorization: `Bearer ${created.token}` }),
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
      headers: proxyHeaders({ "x-quickie-client-ip": "198.51.100.20", authorization: `Bearer ${created.token}` }),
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
      headers: proxyHeaders({ "x-quickie-client-ip": "198.51.100.20", authorization: `Bearer ${created.token}` }),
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
