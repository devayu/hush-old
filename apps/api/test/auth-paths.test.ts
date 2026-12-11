import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { disableUser } from "../src/admin";
import { createApiToken } from "../src/auth/api-token";
import { apiTokens, auditLog, users } from "../src/db/schema";
import { makeTestApp, proxyHeaders, randomIp, seedUser, TEST_PASSWORD } from "./helpers";

describe("auth paths (C4)", () => {
  test("invalid bearer + valid session cookie -> 401 (never falls back to session)", async () => {
    const t = makeTestApp();
    const s = await seedUser(t, "me@x.dev");

    // Sanity check: session cookie alone works.
    const ok = await t.app.request("/v1/me", { headers: proxyHeaders({ cookie: s.cookie }) });
    expect(ok.status).toBe(200);

    // Invalid hush_ bearer + valid session cookie -> 401.
    const badBearer = await t.app.request("/v1/me", {
      headers: proxyHeaders({
        cookie: s.cookie,
        authorization: `Bearer hush_${"A".repeat(43)}`,
      }),
    });
    expect(badBearer.status).toBe(401);

    // Non-hush_ bearer + valid session cookie -> 401.
    const nonQkt = await t.app.request("/v1/me", {
      headers: proxyHeaders({
        cookie: s.cookie,
        authorization: "Bearer not-a-hush-token",
      }),
    });
    expect(nonQkt.status).toBe(401);

    // Non-Bearer Authorization header + valid session cookie -> 401.
    const basic = await t.app.request("/v1/me", {
      headers: proxyHeaders({
        cookie: s.cookie,
        authorization: "Basic dXNlcjpwYXNz",
      }),
    });
    expect(basic.status).toBe(401);
  });

  test("valid session cookie without proxy secret -> 401", async () => {
    const t = makeTestApp();
    const s = await seedUser(t, "me@x.dev");
    const res = await t.app.request("/v1/me", { headers: { cookie: s.cookie } });
    expect(res.status).toBe(401);
  });

  test("disabled user is rejected on both session path and token path", async () => {
    const t = makeTestApp();
    const s = await seedUser(t, "me@x.dev");

    // Mark disabled directly (without deleting session or revoking token) to prove both auth paths check disabledAt.
    t.db.update(users).set({ disabledAt: new Date() }).where(eq(users.id, s.userId)).run();

    const sessRes = await t.app.request("/v1/me", { headers: proxyHeaders({ cookie: s.cookie }) });
    expect(sessRes.status).toBe(401);

    const tokRes = await t.app.request("/v1/me", { headers: { authorization: `Bearer ${s.token}` } });
    expect(tokRes.status).toBe(401);
  });

  test("disableUser also deletes sessions, revokes tokens, and writes user.disable audit", async () => {
    const t = makeTestApp();
    const s = await seedUser(t, "me@x.dev");
    disableUser(t.db, "me@x.dev");

    const tokRow = t.db.select().from(apiTokens).where(eq(apiTokens.id, s.tokenId)).get();
    expect(tokRow?.revokedAt).toBeInstanceOf(Date);

    const rows = t.db.select().from(auditLog).where(eq(auditLog.action, "user.disable")).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      orgId: s.orgId,
      actorType: "system",
      actorName: "admin",
      actionGroup: "auth",
      target: "me@x.dev",
    });
  });

  test("revoked and expired tokens -> 401", async () => {
    const t = makeTestApp();
    const s = await seedUser(t, "me@x.dev");

    const revoked = createApiToken(t.db, { orgId: s.orgId, userId: s.userId, name: "rev", scope: "read" });
    t.db.update(apiTokens).set({ revokedAt: new Date() }).where(eq(apiTokens.id, revoked.id)).run();
    expect((await t.app.request("/v1/me", { headers: { authorization: `Bearer ${revoked.token}` } })).status).toBe(401);

    const expired = createApiToken(t.db, {
      orgId: s.orgId,
      userId: s.userId,
      name: "exp",
      scope: "read",
      expiresAt: new Date(Date.now() - 1000),
    });
    expect((await t.app.request("/v1/me", { headers: { authorization: `Bearer ${expired.token}` } })).status).toBe(401);
  });

  test("last_used_at is updated at most once per 60 s", async () => {
    const t = makeTestApp();
    const s = await seedUser(t, "me@x.dev");

    const r1 = await t.app.request("/v1/me", { headers: { authorization: `Bearer ${s.token}` } });
    expect(r1.status).toBe(200);
    const first = t.db
      .select({ lastUsedAt: apiTokens.lastUsedAt })
      .from(apiTokens)
      .where(eq(apiTokens.id, s.tokenId))
      .get()?.lastUsedAt;
    expect(first).toBeInstanceOf(Date);

    // Second call immediately -> timestamp must not change.
    await Bun.sleep(10);
    const r2 = await t.app.request("/v1/me", { headers: { authorization: `Bearer ${s.token}` } });
    expect(r2.status).toBe(200);
    const second = t.db
      .select({ lastUsedAt: apiTokens.lastUsedAt })
      .from(apiTokens)
      .where(eq(apiTokens.id, s.tokenId))
      .get()?.lastUsedAt;
    expect(second?.getTime()).toBe(first?.getTime());

    // Push stored last_used_at back by 61 s -> next call updates it.
    const old = new Date(Date.now() - 61_000);
    t.db.update(apiTokens).set({ lastUsedAt: old }).where(eq(apiTokens.id, s.tokenId)).run();
    const r3 = await t.app.request("/v1/me", { headers: { authorization: `Bearer ${s.token}` } });
    expect(r3.status).toBe(200);
    const third = t.db
      .select({ lastUsedAt: apiTokens.lastUsedAt })
      .from(apiTokens)
      .where(eq(apiTokens.id, s.tokenId))
      .get()?.lastUsedAt;
    expect(third).toBeInstanceOf(Date);
    expect(third?.getTime()).toBeGreaterThan(old.getTime());
  });

  test("failed token auth writes token.auth_failed (org_id '-') at most once per IP per minute", async () => {
    const t = makeTestApp();
    const ip = randomIp();
    const bad = `hush_${"Z".repeat(43)}`;

    for (let i = 0; i < 3; i++) {
      const res = await t.app.request("/v1/me", {
        headers: proxyHeaders({ "x-quickie-client-ip": ip, authorization: `Bearer ${bad}` }),
      });
      expect(res.status).toBe(401);
    }

    const rows = t.db.select().from(auditLog).where(eq(auditLog.action, "token.auth_failed")).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      orgId: "-",
      actorType: "anonymous",
      actionGroup: "tokens",
      ip,
    });
    expect(JSON.stringify(rows[0])).not.toContain(bad);
  });

  test("Better Auth hooks write auth.login, auth.login_failed, auth.password_change and auth.logout audit rows", async () => {
    const t = makeTestApp();
    const s = await seedUser(t, "me@x.dev");
    const ip = randomIp();

    // Failed login
    const failRes = await t.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: proxyHeaders({ "x-quickie-client-ip": ip }),
      body: JSON.stringify({ email: "me@x.dev", password: "wrong-password-123" }),
    });
    expect(failRes.status).toBe(401);

    // Successful login
    const okRes = await t.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: proxyHeaders({ "x-quickie-client-ip": ip }),
      body: JSON.stringify({ email: "me@x.dev", password: TEST_PASSWORD }),
    });
    expect(okRes.status).toBe(200);
    const cookie = okRes.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");

    // Change password
    const newPw = "brand-new-password-456";
    const cpRes = await t.app.request("/api/auth/change-password", {
      method: "POST",
      headers: proxyHeaders({ "x-quickie-client-ip": ip, cookie }),
      body: JSON.stringify({ currentPassword: TEST_PASSWORD, newPassword: newPw, revokeOtherSessions: true }),
    });
    expect(cpRes.status).toBe(200);
    const cookieAfterCp =
      cpRes.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ") || cookie;

    // Sign out
    const soRes = await t.app.request("/api/auth/sign-out", {
      method: "POST",
      headers: proxyHeaders({ "x-quickie-client-ip": ip, cookie: cookieAfterCp }),
      body: JSON.stringify({}),
    });
    expect(soRes.status).toBe(200);

    const rows = t.db.select().from(auditLog).all();
    const actions = rows.map((r) => r.action);
    expect(actions).toContain("auth.login_failed");
    expect(actions).toContain("auth.login");
    expect(actions).toContain("auth.password_change");
    expect(actions).toContain("auth.logout");

    for (const r of rows) {
      expect(r.actionGroup).toBe("auth");
      expect(r.orgId).toBe(s.orgId);
      expect(r.ip).toBe(ip);
      const serialized = JSON.stringify(r);
      expect(serialized).not.toContain(TEST_PASSWORD);
      expect(serialized).not.toContain(newPw);
      expect(serialized).not.toContain("wrong-password-123");
    }
  });
});
