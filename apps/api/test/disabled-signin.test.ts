import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { disableUser, setUserPassword } from "../src/admin";
import { generateKeyLine } from "../src/crypto/keyring";
import { createDb } from "../src/db/client";
import { runMigrations } from "../src/db/migrate";
import { apiTokens, auditLog, session } from "../src/db/schema";
import { makeTestApp, PROXY_SECRET, proxyHeaders, randomIp, seedUser, TEST_PASSWORD, UI_ORIGIN } from "./helpers";

describe("disabled sign-in and admin password reset (C2/C3)", () => {
  test("disabled user with correct password -> 403 user_disabled, no Set-Cookie, no session row, auth.login_disabled audit", async () => {
    const t = makeTestApp();
    const s = await seedUser(t, "me@x.dev");
    disableUser(t.db, "me@x.dev");
    expect(t.db.select().from(session).all()).toHaveLength(0);

    const ip = randomIp();
    const res = await t.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: proxyHeaders({ "x-hush-client-ip": ip }),
      body: JSON.stringify({ email: "me@x.dev", password: TEST_PASSWORD }),
    });

    expect(res.status).toBe(403);
    expect(res.headers.getSetCookie()).toHaveLength(0);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { error: { code: string; message: string; requestId: string } };
    expect(body.error.code).toBe("user_disabled");
    expect(body.error.requestId).toBeTruthy();

    expect(t.db.select().from(session).all()).toHaveLength(0);

    const auditRows = t.db.select().from(auditLog).where(eq(auditLog.action, "auth.login_disabled")).all();
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      orgId: s.orgId,
      actorType: "user",
      actorId: s.userId,
      actorName: "me@x.dev",
      actionGroup: "auth",
      target: "me@x.dev",
      ip,
    });
  });

  test("wrong password for a disabled user -> generic 401 (no account-state leak)", async () => {
    const t = makeTestApp();
    await seedUser(t, "me@x.dev");
    disableUser(t.db, "me@x.dev");

    const res = await t.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: proxyHeaders(),
      body: JSON.stringify({ email: "me@x.dev", password: "wrong-password-999" }),
    });

    expect(res.status).toBe(401);
    expect(res.headers.getSetCookie()).toHaveLength(0);
    const text = await res.text();
    expect(text.toLowerCase()).not.toContain("disabled");
    expect(t.db.select().from(session).all()).toHaveLength(0);
    expect(t.db.select().from(auditLog).where(eq(auditLog.action, "auth.login_disabled")).all()).toHaveLength(0);
    expect(t.db.select().from(auditLog).where(eq(auditLog.action, "auth.login_failed")).all()).toHaveLength(1);
  });

  test("admin set-password lets enabled user sign in with new password, deletes old sessions, writes audit", async () => {
    const t = makeTestApp();
    const s = await seedUser(t, "me@x.dev");

    // Old session works before password reset.
    expect((await t.app.request("/v1/me", { headers: proxyHeaders({ cookie: s.cookie }) })).status).toBe(200);

    const newPw = "updated-horse-battery-99";
    await setUserPassword(t.db, t.auth, "me@x.dev", newPw);

    // Old sessions are deleted.
    expect(t.db.select().from(session).all()).toHaveLength(0);
    expect((await t.app.request("/v1/me", { headers: proxyHeaders({ cookie: s.cookie }) })).status).toBe(401);

    // API tokens minted before the reset die with the sessions.
    const byToken = await t.app.request("/v1/me", { headers: { authorization: `Bearer ${s.token}` } });
    expect(byToken.status).toBe(401);

    // Old password fails.
    const oldRes = await t.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: proxyHeaders(),
      body: JSON.stringify({ email: "me@x.dev", password: TEST_PASSWORD }),
    });
    expect(oldRes.status).toBe(401);

    // New password succeeds and yields a usable session.
    const newRes = await t.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: proxyHeaders(),
      body: JSON.stringify({ email: "me@x.dev", password: newPw }),
    });
    expect(newRes.status).toBe(200);
    const newCookie = newRes.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    expect((await t.app.request("/v1/me", { headers: proxyHeaders({ cookie: newCookie }) })).status).toBe(200);

    const auditRows = t.db.select().from(auditLog).where(eq(auditLog.action, "user.password_set")).all();
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      orgId: s.orgId,
      actorType: "system",
      actorName: "admin",
      actionGroup: "auth",
      target: "me@x.dev",
    });
    expect(JSON.stringify(auditRows[0])).not.toContain(newPw);
  });

  test("admin CLI set-password and disable-user commands work end-to-end", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hush-admin-test-"));
    try {
      const dbPath = join(dir, "test.db");
      const env = {
        ...process.env,
        HUSH_DB_PATH: dbPath,
        HUSH_MASTER_KEYS: generateKeyLine("k1"),
        HUSH_PROXY_SECRET: PROXY_SECRET,
        BETTER_AUTH_SECRET: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64"),
        HUSH_UI_ORIGIN: UI_ORIGIN,
        // Like production. The bot check is for the sign-up form and must not stop an administrator.
        TURNSTILE_SITE_KEY: "site-key",
        TURNSTILE_SECRET_KEY: "secret-key",
      };
      const runAdmin = async (args: string[], stdinText?: string) => {
        const proc = Bun.spawn(["bun", "apps/api/src/admin.ts", ...args], {
          cwd: join(import.meta.dir, "../../.."),
          env,
          stdin: stdinText !== undefined ? new Response(stdinText) : "ignore",
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
          proc.exited,
        ]);
        return { stdout, stderr, exitCode };
      };

      const created = await runAdmin(["create-user", "--email", "cli@x.dev"], `${TEST_PASSWORD}\n`);
      expect(created.exitCode).toBe(0);

      const org = created.stdout.match(/personal org: (\S+)/)?.[1] ?? "";
      for (const args of [
        ["create-project", "--org", org, "--slug", "demo"],
        ["create-token", "--email", "cli@x.dev", "--name", "t1"],
        ["create-token", "--email", "cli@x.dev", "--name", "t2", "--no-expiry"],
      ]) {
        expect(await runAdmin(args)).toMatchObject({ exitCode: 0 });
      }
      const setSecret = await runAdmin(
        ["set-secret", "--org", org, "--project", "demo", "--env", "dev", "K"],
        "value-1\n",
      );
      expect(setSecret).toMatchObject({ exitCode: 0 });

      const reset = await runAdmin(["set-password", "--email", "cli@x.dev"], "brand-new-cli-password-1\n");
      expect(reset.exitCode).toBe(0);
      expect(reset.stdout).toContain("updated password for cli@x.dev");

      const disabled = await runAdmin(["disable-user", "--email", "cli@x.dev"]);
      expect(disabled.exitCode).toBe(0);
      expect(disabled.stdout).toContain("disabled user cli@x.dev");

      const db = createDb(dbPath);
      runMigrations(db);
      const actions = db
        .select({ action: auditLog.action })
        .from(auditLog)
        .all()
        .map((r) => r.action);
      expect(actions).toEqual(
        expect.arrayContaining(["user.create", "project.create", "secret.create", "token.create"]),
      );
      const tokens = db.select().from(apiTokens).all();
      expect(tokens.map((x) => x.expiresAt === null)).toEqual([false, true]);
      expect(tokens.every((x) => x.revokedAt !== null)).toBe(true);
      expect(actions).toContain("user.password_set");
      expect(actions).toContain("user.disable");
      db.$client.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
