import { describe, expect, test } from "bun:test";
import {
  AUDIT_ACTIONS,
  AUDIT_EVENT_KEYS,
  AUDIT_GROUPS,
  type AuditEvent,
  type AuditListResponse,
  type TokenCreateResponse,
} from "@hush/shared";
import { eq } from "drizzle-orm";
import { disableUser, setUserPassword } from "../src/admin";
import { hashToken } from "../src/auth/api-token";
import { auditLog, orgMembers } from "../src/db/schema";
import { boundText, writeAuditRow } from "../src/services/audit";
import { browser, makeTestApp, proxyHeaders, randomIp, seedUser, TEST_PASSWORD } from "./helpers";

const EXPECTED_KEYS_SORTED = [...AUDIT_EVENT_KEYS].sort();

describe("audit read API & event coverage", () => {
  test("every AuditAction maps to exactly one of the four groups", () => {
    const validGroups = new Set<string>(AUDIT_GROUPS);
    expect(AUDIT_GROUPS).toEqual(["writes", "reveals", "auth", "tokens"]);

    const actions = Object.keys(AUDIT_ACTIONS);
    expect(actions.length).toBe(52);
    for (const [action, group] of Object.entries(AUDIT_ACTIONS)) {
      expect(typeof action).toBe("string");
      expect(validGroups.has(group)).toBe(true);
    }

    // Auth and token actions
    expect(AUDIT_ACTIONS["auth.login"]).toBe("auth");
    expect(AUDIT_ACTIONS["auth.login_failed"]).toBe("auth");
    expect(AUDIT_ACTIONS["auth.login_disabled"]).toBe("auth");
    expect(AUDIT_ACTIONS["auth.logout"]).toBe("auth");
    expect(AUDIT_ACTIONS["auth.password_change"]).toBe("auth");
    expect(AUDIT_ACTIONS["user.disable"]).toBe("auth");
    expect(AUDIT_ACTIONS["user.password_set"]).toBe("auth");
    expect(AUDIT_ACTIONS["token.auth_failed"]).toBe("tokens");
    expect(AUDIT_ACTIONS["token.create"]).toBe("tokens");
    expect(AUDIT_ACTIONS["token.revoke"]).toBe("tokens");
  });

  test("writes, reveals, copy, export, login, token events write one row with right group; listing writes none; group+project filters; exact AuditEvent keys; actor snapshots survive revoke; no secret/token/password leaks", async () => {
    const t = makeTestApp({ config: { signupMode: "open" } });
    const owner = await seedUser(t, "owner@x.dev");
    const ip = randomIp();

    const secretA = "SUPER_SECRET_VALUE_ALPHA_1111";
    const secretB = "SUPER_SECRET_VALUE_BETA_2222";
    const secretBatch = "SUPER_SECRET_VALUE_BATCH_3333";
    const newPassword = "new-super-secret-password-9999";

    const getAudit = async (query = ""): Promise<AuditListResponse> => {
      const res = await t.app.request(`/v1/orgs/${owner.orgSlug}/audit${query}`, {
        headers: proxyHeaders({ cookie: owner.cookie }),
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      return (await res.json()) as AuditListResponse;
    };

    // 1. Auth events: failed login, login, change-password, logout
    expect(
      (
        await t.app.request("/api/auth/sign-in/email", {
          method: "POST",
          headers: proxyHeaders({ "x-hush-client-ip": ip }),
          body: JSON.stringify({ email: "owner@x.dev", password: "wrong-password-12345" }),
        })
      ).status,
    ).toBe(401);

    const loginRes = await t.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: proxyHeaders({ "x-hush-client-ip": ip }),
      body: JSON.stringify({ email: "owner@x.dev", password: TEST_PASSWORD }),
    });
    expect(loginRes.status).toBe(200);
    const loginCookie = loginRes.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");

    const cpRes = await t.app.request("/api/auth/change-password", {
      method: "POST",
      headers: proxyHeaders({ "x-hush-client-ip": ip, cookie: loginCookie }),
      body: JSON.stringify({ currentPassword: TEST_PASSWORD, newPassword, revokeOtherSessions: false }),
    });
    expect(cpRes.status).toBe(200);
    expect(
      (
        await t.app.request("/api/auth/sign-out", {
          method: "POST",
          headers: proxyHeaders({ "x-hush-client-ip": ip, cookie: loginCookie }),
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(200);

    // 2. Token create (with a distinct name so we can verify actor snapshots survive revocation)
    const botRes = await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
      method: "POST",
      headers: proxyHeaders({ cookie: owner.cookie }),
      body: JSON.stringify({ name: "deploy-bot", scope: "write", password: newPassword }),
    });
    expect(botRes.status).toBe(201);
    const bot = (await botRes.json()) as TokenCreateResponse;
    const botHash = hashToken(bot.token);

    // Failed token auth -> stored under org_id "-" (actionGroup = "tokens"), must not leak into owner's org audit
    const badBearer = `hush_${"X".repeat(43)}`;
    expect(
      (
        await t.app.request("/v1/me", {
          headers: proxyHeaders({ "x-hush-client-ip": ip, authorization: `Bearer ${badBearer}` }),
        })
      ).status,
    ).toBe(401);
    const failedTokRows = t.db.select().from(auditLog).where(eq(auditLog.action, "token.auth_failed")).all();
    expect(failedTokRows).toHaveLength(1);
    expect(failedTokRows[0]?.actionGroup).toBe("tokens");
    expect(failedTokRows[0]?.orgId).toBe("-");

    // 3. Writes & reveals on project `alpha` and project `beta` using the `deploy-bot` token
    const botHeaders = { authorization: `Bearer ${bot.token}`, "content-type": "application/json" };
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects`, {
          method: "POST",
          headers: botHeaders,
          body: JSON.stringify({ slug: "alpha", name: "Alpha" }),
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha`, {
          method: "PATCH",
          headers: botHeaders,
          body: JSON.stringify({ name: "Alpha Renamed" }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs`, {
          method: "POST",
          headers: botHeaders,
          body: JSON.stringify({ slug: "qa", name: "QA" }),
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs/dev/secrets/API_KEY`, {
          method: "PUT",
          headers: botHeaders,
          body: JSON.stringify({ value: secretA }),
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs/dev/secrets/API_KEY`, {
          method: "PUT",
          headers: botHeaders,
          body: JSON.stringify({ value: secretB }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs/dev/secrets/batch`, {
          method: "POST",
          headers: botHeaders,
          body: JSON.stringify({ upsert: { BATCH_KEY: secretBatch }, delete: [] }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs/dev/secrets/API_KEY`, {
          method: "DELETE",
          headers: { authorization: `Bearer ${bot.token}` },
        })
      ).status,
    ).toBe(204);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs/dev/secrets/API_KEY/restore`, {
          method: "POST",
          headers: botHeaders,
          body: JSON.stringify({ version: 1 }),
        })
      ).status,
    ).toBe(200);

    // Reveal (1 row) and export (200 = 1 row; 304 = 1 row)
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs/dev/secrets/API_KEY`, {
          headers: { authorization: `Bearer ${bot.token}` },
        })
      ).status,
    ).toBe(200);
    const expRes = await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs/dev/export`, {
      headers: { authorization: `Bearer ${bot.token}` },
    });
    expect(expRes.status).toBe(200);
    const etag = expRes.headers.get("etag") ?? "";
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs/dev/export`, {
          headers: { authorization: `Bearer ${bot.token}`, "if-none-match": etag },
        })
      ).status,
    ).toBe(304);

    // Second project `beta` + copy from `alpha/dev` into `beta/dev` + delete env `qa`
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects`, {
          method: "POST",
          headers: botHeaders,
          body: JSON.stringify({ slug: "beta", name: "Beta" }),
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/beta/envs/dev/secrets/copy`, {
          method: "POST",
          headers: botHeaders,
          body: JSON.stringify({ fromProject: "alpha", fromEnv: "dev", overwrite: false }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs/qa`, {
          method: "DELETE",
          headers: { authorization: `Bearer ${bot.token}` },
        })
      ).status,
    ).toBe(204);

    // Verify listing keys/projects/matrix/versions/tokens writes ZERO audit rows
    const countBeforeLists = t.db.select().from(auditLog).where(eq(auditLog.orgId, owner.orgId)).all().length;
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs/dev/secrets`, {
          headers: { authorization: `Bearer ${bot.token}` },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/matrix`, {
          headers: { authorization: `Bearer ${bot.token}` },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/alpha/envs/dev/secrets/API_KEY/versions`, {
          headers: { authorization: `Bearer ${bot.token}` },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects`, {
          headers: { authorization: `Bearer ${bot.token}` },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens`, {
          headers: { authorization: `Bearer ${bot.token}` },
        })
      ).status,
    ).toBe(200);
    const countAfterLists = t.db.select().from(auditLog).where(eq(auditLog.orgId, owner.orgId)).all().length;
    expect(countAfterLists).toBe(countBeforeLists);

    // Soft-delete `beta` and revoke `deploy-bot`
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects/beta`, {
          method: "DELETE",
          headers: { authorization: `Bearer ${bot.token}` },
        })
      ).status,
    ).toBe(204);
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/tokens/${bot.meta.id}`, {
          method: "DELETE",
          headers: proxyHeaders({ cookie: owner.cookie }),
        })
      ).status,
    ).toBe(204);

    // Fetch all events (limit 100)
    const all = await getAudit("?limit=100");
    expect(all.nextCursor).toBeNull();
    expect(all.events.length).toBeGreaterThanOrEqual(19);

    // Exact AuditEvent key set + ISO 8601 `at` + group matches AUDIT_ACTIONS[action]
    for (const ev of all.events) {
      expect(Object.keys(ev).sort()).toEqual(EXPECTED_KEYS_SORTED);
      expect(new Date(ev.at).toISOString()).toBe(ev.at);
      expect(ev.group).toBe(AUDIT_ACTIONS[ev.action]);
    }

    // Verify expected action counts (each happened exactly once except project.create which happened twice)
    const countOf = (action: string) => all.events.filter((e) => e.action === action).length;
    expect(countOf("project.create")).toBe(2);
    expect(countOf("project.update")).toBe(1);
    expect(countOf("project.delete")).toBe(1);
    expect(countOf("env.create")).toBe(1);
    expect(countOf("env.delete")).toBe(1);
    expect(countOf("secret.create")).toBe(1);
    expect(countOf("secret.update")).toBe(1);
    expect(countOf("secret.delete")).toBe(1);
    expect(countOf("secret.restore")).toBe(1);
    expect(countOf("secrets.batch")).toBe(1);
    expect(countOf("secrets.copy")).toBe(1);
    expect(countOf("secret.reveal")).toBe(1);
    expect(countOf("secrets.export")).toBe(2); // the 200 and the 304
    expect(countOf("auth.login")).toBe(1);
    expect(countOf("auth.login_failed")).toBe(1);
    expect(countOf("auth.password_change")).toBe(1);
    expect(countOf("auth.logout")).toBe(1);
    expect(countOf("token.create")).toBe(1);
    expect(countOf("token.revoke")).toBe(1);
    expect(countOf("token.auth_failed")).toBe(0); // org "-" is never mixed into an org's audit

    // Verify actorName & actorTokenPrefix survive token revocation
    const botWrite = all.events.find((e) => e.action === "secret.create");
    expect(botWrite).toMatchObject({
      actorType: "token",
      actorName: "deploy-bot",
      actorTokenPrefix: `hush_${bot.meta.displayPrefix}`,
      projectSlug: "alpha",
      environmentSlug: "dev",
      secretKey: "API_KEY",
    });

    // `?group=` returns ONLY that group for each of the four
    for (const g of AUDIT_GROUPS) {
      const byGroup = await getAudit(`?group=${g}&limit=100`);
      expect(byGroup.events.length).toBeGreaterThan(0);
      for (const ev of byGroup.events) {
        expect(ev.group).toBe(g);
      }
      const expected = all.events.filter((e) => e.group === g).map((e) => e.id);
      expect(byGroup.events.map((e) => e.id)).toEqual(expected);
    }

    // Combined `?group=&project=` filters
    const alphaWrites = await getAudit("?group=writes&project=alpha&limit=100");
    expect(alphaWrites.events.length).toBeGreaterThan(0);
    for (const ev of alphaWrites.events) {
      expect(ev.group).toBe("writes");
      expect(ev.projectSlug).toBe("alpha");
    }
    const betaWrites = await getAudit("?group=writes&project=beta&limit=100");
    expect(betaWrites.events.map((e) => e.action).sort()).toEqual(["project.create", "project.delete", "secrets.copy"]);

    const alphaReveals = await getAudit("?group=reveals&project=alpha&limit=100");
    expect(alphaReveals.events.map((e) => e.action).sort()).toEqual([
      "secret.reveal",
      "secrets.export",
      "secrets.export",
    ]);

    const betaReveals = await getAudit("?group=reveals&project=beta&limit=100");
    expect(betaReveals.events).toHaveLength(0);

    // No secret value, token, token hash or password appears in any API audit response or raw DB row
    const apiDump = JSON.stringify(all);
    const dbDump = JSON.stringify(t.db.select().from(auditLog).all());
    for (const forbidden of [
      secretA,
      secretB,
      secretBatch,
      bot.token,
      botHash,
      owner.token,
      TEST_PASSWORD,
      newPassword,
      badBearer,
    ]) {
      expect(apiDump).not.toContain(forbidden);
      expect(dbDump).not.toContain(forbidden);
    }
  });

  test("M1 admin & disabled-login audit events (user.password_set, user.disable, auth.login_disabled) appear under group=auth", async () => {
    const t = makeTestApp({ config: { signupMode: "open" } });
    const owner = await seedUser(t, "owner@x.dev");
    const target = await seedUser(t, "target@x.dev");

    // The target can't read the audit log once disabled, so the owner reads it as an admin of the target's org.
    t.db
      .insert(orgMembers)
      .values({ orgId: target.orgId, userId: owner.userId, role: "admin", createdAt: new Date() })
      .run();

    const pw = "admin-reset-password-1234";
    await setUserPassword(t.db, t.auth, "target@x.dev", pw);
    disableUser(t.db, "target@x.dev");

    // Disabled login attempt with correct password -> 403 user_disabled + auth.login_disabled row
    const disRes = await t.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: proxyHeaders({ "x-hush-client-ip": randomIp() }),
      body: JSON.stringify({ email: "target@x.dev", password: pw }),
    });
    expect(disRes.status).toBe(403);

    const res = await t.app.request(`/v1/orgs/${target.orgSlug}/audit?group=auth&limit=50`, {
      headers: proxyHeaders({ cookie: owner.cookie }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as AuditListResponse;
    const actions = body.events.map((e) => e.action);
    expect(actions).toContain("user.password_set");
    expect(actions).toContain("user.disable");
    expect(actions).toContain("auth.login_disabled");
    for (const ev of body.events) {
      expect(ev.group).toBe("auth");
      expect(Object.keys(ev).sort()).toEqual(EXPECTED_KEYS_SORTED);
    }
    expect(JSON.stringify(body)).not.toContain(pw);
  });

  test("over-long User-Agent and sign-in email are stored truncated to 255 code points; event keeps the exact AuditEvent shape", async () => {
    const t = makeTestApp();
    const owner = await seedUser(t, "owner@x.dev");
    const ip = randomIp();
    const longUa = `UA-${"u".repeat(5_000)}`;

    // Authenticated write with a huge User-Agent -> audit row's userAgent capped at 255
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects`, {
          method: "POST",
          headers: proxyHeaders({ cookie: owner.cookie, "user-agent": longUa }),
          body: JSON.stringify({ slug: "ua", name: "UA" }),
        })
      ).status,
    ).toBe(201);
    const list = (await (
      await t.app.request(`/v1/orgs/${owner.orgSlug}/audit?group=writes`, {
        headers: proxyHeaders({ cookie: owner.cookie }),
      })
    ).json()) as AuditListResponse;
    const ev = list.events.find((e) => e.action === "project.create") as AuditEvent;
    expect(ev).toBeDefined();
    expect(Object.keys(ev).sort()).toEqual(EXPECTED_KEYS_SORTED);
    expect(ev.userAgent).toBe(longUa.slice(0, 255));
    expect(ev.projectSlug).toBe("ua");

    // Strangers can't leave rows that nobody can read or delete.
    const longEmail = `${"e".repeat(400)}@x.dev`;
    const failed = await t.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: proxyHeaders({ "x-hush-client-ip": ip, "user-agent": longUa }),
      body: JSON.stringify({ email: longEmail, password: "wrong-password-12345" }),
    });
    expect(failed.status).toBe(400);
    expect(t.db.select().from(auditLog).where(eq(auditLog.ip, ip)).all()).toHaveLength(0);

    // Truncation counts code points and never splits a surrogate pair
    const emojiTarget = `${"a".repeat(254)}😀${"b".repeat(10)}`;
    writeAuditRow(t.db, {
      orgId: owner.orgId,
      actorType: "system",
      action: "user.disable",
      target: emojiTarget,
      userAgent: "😀".repeat(300),
      requestId: "req-bound",
    });
    const bounded = t.db.select().from(auditLog).where(eq(auditLog.requestId, "req-bound")).get();
    expect(bounded?.target).toBe(`${"a".repeat(254)}😀`);
    expect(bounded?.userAgent).toBe("😀".repeat(255));
    expect(boundText("short")).toBe("short");
    expect(boundText(undefined)).toBeNull();
  });

  test("cursor pagination: id desc order, no duplicates/gaps, exact-boundary nextCursor=null, query validation", async () => {
    const t = makeTestApp();
    const owner = await seedUser(t, "owner@x.dev");

    // Create 1 project + 8 secrets -> 9 write events
    expect(
      (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/projects`, {
          method: "POST",
          headers: proxyHeaders({ cookie: owner.cookie }),
          body: JSON.stringify({ slug: "demo", name: "Demo" }),
        })
      ).status,
    ).toBe(201);
    for (let i = 1; i <= 8; i++) {
      const path = `/v1/orgs/${owner.orgSlug}/projects/demo/envs/dev/secrets/KEY_${i}`;
      const r = await browser(t, owner.cookie).put(path, { value: `val-${i}` });
      expect(r.status).toBe(201);
    }

    const full = (await (
      await t.app.request(`/v1/orgs/${owner.orgSlug}/audit?limit=100`, {
        headers: proxyHeaders({ cookie: owner.cookie }),
      })
    ).json()) as AuditListResponse;
    expect(full.events).toHaveLength(9);
    expect(full.nextCursor).toBeNull();

    // Exact-multiple limit (9 events, limit=9) -> nextCursor must be null
    const exact = (await (
      await t.app.request(`/v1/orgs/${owner.orgSlug}/audit?limit=9`, {
        headers: proxyHeaders({ cookie: owner.cookie }),
      })
    ).json()) as AuditListResponse;
    expect(exact.events).toHaveLength(9);
    expect(exact.nextCursor).toBeNull();

    // Paginate with limit=4 -> pages of 4, 4, 1
    const collected: AuditEvent[] = [];
    const pageSizes: number[] = [];
    let cursor: string | null = null;
    for (;;) {
      const qs = cursor ? `?limit=4&cursor=${encodeURIComponent(cursor)}` : "?limit=4";
      const page = (await (
        await t.app.request(`/v1/orgs/${owner.orgSlug}/audit${qs}`, {
          headers: proxyHeaders({ cookie: owner.cookie }),
        })
      ).json()) as AuditListResponse;
      pageSizes.push(page.events.length);
      collected.push(...page.events);
      cursor = page.nextCursor;
      if (!cursor) break;
    }

    expect(pageSizes).toEqual([4, 4, 1]);
    expect(collected.map((e) => e.id)).toEqual(full.events.map((e) => e.id));
    // Strictly descending id order
    for (let i = 1; i < collected.length; i++) {
      expect((collected[i - 1]?.id ?? "") > (collected[i]?.id ?? "")).toBe(true);
    }

    // Invalid query parameters -> 400 validation_failed
    for (const badQs of ["?group=unknown", "?limit=0", "?limit=101", "?limit=abc", "?limit=-5", "?project=BAD_SLUG"]) {
      const bad = await t.app.request(`/v1/orgs/${owner.orgSlug}/audit${badQs}`, {
        headers: proxyHeaders({ cookie: owner.cookie }),
      });
      expect(bad.status).toBe(400);
    }
  });

  test("cross-org read -> 404; member/viewer/read/restricted tokens -> 403", async () => {
    const t = makeTestApp({ config: { signupMode: "open" } });
    const alice = await seedUser(t, "alice@a.dev");
    const bob = await seedUser(t, "bob@b.dev");
    const carol = await seedUser(t, "carol@c.dev");

    // Cross-org -> 404 for both session and token
    expect(
      (
        await t.app.request(`/v1/orgs/${bob.orgSlug}/audit`, {
          headers: proxyHeaders({ cookie: alice.cookie }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await t.app.request(`/v1/orgs/${bob.orgSlug}/audit`, {
          headers: { authorization: `Bearer ${alice.token}` },
        })
      ).status,
    ).toBe(404);

    // Member & viewer in Alice's org -> 403
    t.db
      .insert(orgMembers)
      .values([
        { orgId: alice.orgId, userId: bob.userId, role: "member", createdAt: new Date() },
        { orgId: alice.orgId, userId: carol.userId, role: "viewer", createdAt: new Date() },
      ])
      .run();
    expect(
      (
        await t.app.request(`/v1/orgs/${alice.orgSlug}/audit`, {
          headers: proxyHeaders({ cookie: bob.cookie }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await t.app.request(`/v1/orgs/${alice.orgSlug}/audit`, {
          headers: proxyHeaders({ cookie: carol.cookie }),
        })
      ).status,
    ).toBe(403);

    // Unrestricted write token (owner) -> 200; read token & project-restricted token -> 403
    expect(
      (
        await t.app.request(`/v1/orgs/${alice.orgSlug}/audit`, {
          headers: { authorization: `Bearer ${alice.token}` },
        })
      ).status,
    ).toBe(200);

    expect(
      (
        await t.app.request(`/v1/orgs/${alice.orgSlug}/projects`, {
          method: "POST",
          headers: proxyHeaders({ cookie: alice.cookie }),
          body: JSON.stringify({ slug: "demo", name: "Demo" }),
        })
      ).status,
    ).toBe(201);

    const roTok = (await (
      await t.app.request(`/v1/orgs/${alice.orgSlug}/tokens`, {
        method: "POST",
        headers: proxyHeaders({ cookie: alice.cookie }),
        body: JSON.stringify({ name: "ro", scope: "read", password: TEST_PASSWORD }),
      })
    ).json()) as TokenCreateResponse;
    const projTok = (await (
      await t.app.request(`/v1/orgs/${alice.orgSlug}/tokens`, {
        method: "POST",
        headers: proxyHeaders({ cookie: alice.cookie }),
        body: JSON.stringify({ name: "proj", scope: "write", project: "demo", password: TEST_PASSWORD }),
      })
    ).json()) as TokenCreateResponse;

    expect(
      (
        await t.app.request(`/v1/orgs/${alice.orgSlug}/audit`, {
          headers: { authorization: `Bearer ${roTok.token}` },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await t.app.request(`/v1/orgs/${alice.orgSlug}/audit`, {
          headers: { authorization: `Bearer ${projTok.token}` },
        })
      ).status,
    ).toBe(403);
  });
});

test("a long list of names takes little room in the log, and still says how many", async () => {
  const t = makeTestApp();
  const me = await seedUser(t, "me@x.dev");
  const send = (path: string, body: object) =>
    t.app.request(`/v1/orgs/${me.orgSlug}/projects${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${me.token}` },
      body: JSON.stringify(body),
    });
  await send("", { slug: "app", name: "App" });
  const names = Array.from({ length: 200 }, (_, i) => `K${String(i).padStart(4, "0")}${"X".repeat(200)}`);
  const upsert = Object.fromEntries(names.map((k) => [k, "v"]));
  expect((await send("/app/envs/dev/secrets/batch", { upsert })).status).toBe(200);
  const row = t.db.select().from(auditLog).where(eq(auditLog.action, "secrets.batch")).get();
  expect(row?.metadata?.length).toBeLessThan(4096);
  expect(JSON.parse(row?.metadata ?? "")).toMatchObject({
    created: names.slice(0, 10),
    createdCount: 200,
    updated: [],
  });
});
