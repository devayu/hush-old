import { describe, expect, test } from "bun:test";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { and, eq, like } from "drizzle-orm";
import { resetTwoFactor } from "../src/admin";
import { auditLog, session, twoFactor, users, verification } from "../src/db/schema";
import { type Json, makeTestApp, browser as open, seedUser, TEST_PASSWORD, type TestApp } from "./helpers";

const browser = (t: TestApp, cookie = "") => {
  const b = open(t, cookie);
  return { ...b, signIn: (password = TEST_PASSWORD) => b.signIn("me@x.dev", password) };
};

const secretOf = (uri: unknown) => {
  const encoded = new URL(String(uri)).searchParams.get("secret") ?? "";
  return new TextDecoder().decode(base32.decode(encoded));
};
const totp = (secret: string) => createOTP(secret, { digits: 6, period: 30 }).totp();
/** Never valid in the accepted window. */
async function wrongTotp(secret: string) {
  const near = await Promise.all(
    [-2, -1, 0, 1, 2].map((n) => createOTP(secret).hotp(Math.floor(Date.now() / 30_000) + n)),
  );
  return ["000000", "111111", "222222", "333333", "444444", "555555"].find((c) => !near.includes(c)) ?? "999999";
}

async function withAuthenticator() {
  const t = makeTestApp();
  const s = await seedUser(t, "me@x.dev");
  const b = browser(t, s.cookie);
  const setup = await b.post("/api/auth/two-factor/enable", { password: TEST_PASSWORD });
  const secret = secretOf(setup.body.totpURI);
  const on = await b.post("/api/auth/two-factor/verify-totp", { code: await totp(secret) });
  expect(on.status).toBe(200);
  return { t, s, b, secret, backupCodes: setup.body.backupCodes as string[] };
}

const actions = (t: TestApp) =>
  t.db
    .select({ action: auditLog.action })
    .from(auditLog)
    .all()
    .map((r) => r.action);

describe("authenticator setup", () => {
  test("needs the password, and stays off until a code is confirmed", async () => {
    const t = makeTestApp();
    const s = await seedUser(t, "me@x.dev");
    const b = browser(t, s.cookie);
    expect((await b.post("/api/auth/two-factor/enable")).status).toBe(400);
    const wrong = await b.post("/api/auth/two-factor/enable", { password: "not-the-password" });
    expect(wrong).toMatchObject({ status: 403, body: { code: "invalid_password" } });

    const setup = await b.post("/api/auth/two-factor/enable", { password: TEST_PASSWORD });
    expect(setup.status).toBe(200);
    expect(setup.body.totpURI).toStartWith("otpauth://totp/hush:");
    expect(setup.body.backupCodes).toHaveLength(10);

    // Abandoning setup here must not lock anyone out.
    const other = browser(t);
    expect((await other.signIn()).body.twoFactorRedirect).toBeUndefined();
    expect(await other.signedIn()).toBe(true);

    const secret = secretOf(setup.body.totpURI);
    const bad = await b.post("/api/auth/two-factor/verify-totp", { code: await wrongTotp(secret) });
    expect(bad.status).toBe(401);
    expect((await b.get("/v1/me")).body.security).toEqual({
      twoFactor: false,
      password: true,
      github: false,
      passkey: false,
    });
    await b.post("/api/auth/two-factor/verify-totp", { code: await totp(secret) });
    expect((await b.get("/v1/me")).body.security).toEqual({
      twoFactor: true,
      password: true,
      github: false,
      passkey: false,
    });

    // Sessions from before never proved the second factor.
    expect(await other.signedIn()).toBe(false);
    expect(await b.signedIn()).toBe(true);
    expect(actions(t).filter((a) => a === "auth.two_factor_on")).toHaveLength(1);
  });

  test("secret and backup codes are stored encrypted", async () => {
    const { t, secret, backupCodes } = await withAuthenticator();
    const row = JSON.stringify(t.db.select().from(twoFactor).get());
    expect(row).not.toContain(secret);
    expect(row).not.toContain(backupCodes[0] as string);
  });
});

describe("sign-in with an authenticator", () => {
  test("the password alone gives no session and is not logged as a sign-in", async () => {
    const { t, secret } = await withAuthenticator();
    const before = t.db.select().from(session).all().length;
    const b = browser(t);
    const res = await b.signIn();
    expect(res).toMatchObject({ status: 200, body: { twoFactorRedirect: true } });
    expect(await b.signedIn()).toBe(false);
    expect(t.db.select().from(session).all()).toHaveLength(before);
    expect(actions(t)).not.toContain("auth.login");

    const bad = await b.post("/api/auth/two-factor/verify-totp", { code: await wrongTotp(secret) });
    expect(bad).toMatchObject({ status: 401, body: { code: "INVALID_CODE" } });
    expect(actions(t)).toContain("auth.two_factor_failed");
    expect(await b.signedIn()).toBe(false);

    expect((await b.post("/api/auth/two-factor/verify-totp", { code: await totp(secret) })).status).toBe(200);
    expect(await b.signedIn()).toBe(true);
    const row = t.db.select().from(auditLog).where(eq(auditLog.action, "auth.login")).all();
    expect(row).toHaveLength(1);
    expect(row[0]?.metadata).toContain("authenticator");
  });

  test("a session can't be used to try codes", async () => {
    const { b, secret, backupCodes } = await withAuthenticator();
    for (const code of [await wrongTotp(secret), await totp(secret)]) {
      const res = await b.post("/api/auth/two-factor/verify-totp", { code });
      expect(res).toMatchObject({ status: 409, body: { code: "conflict" } });
    }
    const backup = await b.post("/api/auth/two-factor/verify-backup-code", { code: backupCodes[0] });
    expect(backup.status).toBe(409);
    expect(await b.signedIn()).toBe(true);
  });

  test("a wrong password never reaches the code step", async () => {
    const { t } = await withAuthenticator();
    const res = await browser(t).signIn("wrong-password-123");
    expect(res.status).toBe(401);
    expect(res.body.twoFactorRedirect).toBeUndefined();
  });

  test("each backup code works once", async () => {
    const { t, backupCodes } = await withAuthenticator();
    const code = backupCodes[0];
    const first = browser(t);
    await first.signIn();
    expect((await first.post("/api/auth/two-factor/verify-backup-code", { code })).status).toBe(200);
    expect(await first.signedIn()).toBe(true);
    const second = browser(t);
    await second.signIn();
    expect((await second.post("/api/auth/two-factor/verify-backup-code", { code })).status).toBe(401);
    expect(await second.signedIn()).toBe(false);
  });

  test("five wrong codes end the challenge, ten lock codes for the account", async () => {
    const { t, secret } = await withAuthenticator();
    const bad = await wrongTotp(secret);
    const b = browser(t);
    await b.signIn();
    for (let i = 0; i < 5; i++) await b.post("/api/auth/two-factor/verify-totp", { code: bad });
    expect((await b.post("/api/auth/two-factor/verify-totp", { code: await totp(secret) })).status).toBe(400);
    expect(await b.signedIn()).toBe(false);

    const again = browser(t);
    await again.signIn();
    for (let i = 0; i < 5; i++) await again.post("/api/auth/two-factor/verify-totp", { code: bad });
    const locked = browser(t);
    await locked.signIn();
    const res = await locked.post("/api/auth/two-factor/verify-totp", { code: await totp(secret) });
    expect(res).toMatchObject({ status: 429, body: { error: { code: "rate_limited", retryAfterSeconds: 900 } } });
  });

  test("a trusted device skips the code until the password changes", async () => {
    const { t, b, secret } = await withAuthenticator();
    const laptop = browser(t);
    await laptop.signIn();
    await laptop.post("/api/auth/two-factor/verify-totp", { code: await totp(secret), trustDevice: true });
    expect((await laptop.signIn()).body.twoFactorRedirect).toBeUndefined();
    expect(await laptop.signedIn()).toBe(true);
    // The cookie belongs to one browser.
    expect((await browser(t).signIn()).body.twoFactorRedirect).toBe(true);

    const changed = await b.post("/api/auth/change-password", {
      currentPassword: TEST_PASSWORD,
      newPassword: "another-long-password",
      revokeOtherSessions: true,
      code: await totp(secret),
    });
    expect(changed.status).toBe(200);
    expect((await laptop.signIn("another-long-password")).body.twoFactorRedirect).toBe(true);
  });

  test("a session can only be created after the code, whatever endpoint asks", async () => {
    const { t, s } = await withAuthenticator();
    const ctx = await t.auth.$context;
    await expect(ctx.internalAdapter.createSession(s.userId)).rejects.toThrow();
  });
});

describe("proof of identity for sensitive changes", () => {
  const token = (extra: Json) => ({ name: "ci", scope: "read", ...extra });

  test("creating a token needs a code, and the password no longer counts", async () => {
    const { b, s, secret, backupCodes } = await withAuthenticator();
    const path = `/v1/orgs/${s.orgSlug}/tokens`;
    expect(await b.post(path, token({ password: TEST_PASSWORD }))).toMatchObject({
      status: 400,
      body: { error: { details: [{ path: "code" }] } },
    });
    const wrong = await b.post(path, token({ code: await wrongTotp(secret) }));
    expect(wrong).toMatchObject({ status: 403, body: { error: { code: "invalid_code" } } });
    expect((await b.post(path, token({ code: await totp(secret) }))).status).toBe(201);
    expect((await b.post(path, token({ code: backupCodes[3] }))).status).toBe(201);
    expect((await b.post(path, token({ code: backupCodes[3] }))).status).toBe(403);
    expect((await b.post(path, token({ code: await totp(secret) }))).status).toBe(429);
  });

  test("changing the password and turning the authenticator off need both password and code", async () => {
    const { t, b, secret } = await withAuthenticator();
    const change = { currentPassword: TEST_PASSWORD, newPassword: "another-long-password" };
    expect((await b.post("/api/auth/change-password", change)).status).toBe(400);
    expect((await b.post("/api/auth/two-factor/disable", { password: TEST_PASSWORD })).status).toBe(400);
    expect((await b.post("/api/auth/two-factor/disable", { code: await totp(secret) })).status).toBe(400);
    expect(t.db.select().from(twoFactor).all()).toHaveLength(1);

    const off = await b.post("/api/auth/two-factor/disable", { password: TEST_PASSWORD, code: await totp(secret) });
    expect(off.status).toBe(200);
    expect(t.db.select().from(twoFactor).all()).toHaveLength(0);
    expect(actions(t)).toContain("auth.two_factor_off");
    const fresh = browser(t);
    await fresh.signIn();
    expect(await fresh.signedIn()).toBe(true);
  });

  test("new backup codes replace the old ones", async () => {
    const { t, b, secret, backupCodes } = await withAuthenticator();
    const res = await b.post("/api/auth/two-factor/generate-backup-codes", {
      password: TEST_PASSWORD,
      code: await totp(secret),
    });
    expect(res.body.backupCodes).toHaveLength(10);
    const other = browser(t);
    await other.signIn();
    expect((await other.post("/api/auth/two-factor/verify-backup-code", { code: backupCodes[0] })).status).toBe(401);
  });
});

test("only the listed auth endpoints exist", async () => {
  const { t } = await withAuthenticator();
  const b = browser(t);
  for (const path of [
    "/sign-in/email-otp",
    "/two-factor/get-totp-uri",
    "/two-factor/send-otp",
    "/two-factor/verify-otp",
    "/email-otp/check-verification-otp",
    "/email-otp/change-email",
    "/forget-password/email-otp",
    "/request-password-reset",
    "/update-user",
    "/list-sessions",
    "/unlink-account",
    "/get-access-token",
    "/two-factor//disable",
    "/two-factor/%64isable",
  ]) {
    expect((await b.post(`/api/auth${path}`)).status).toBe(404);
  }
  expect((await b.get("/api/auth/list-accounts")).status).toBe(404);
  expect((await b.get("/api/auth/ok")).status).toBe(404);
});

test("admin reset-2fa removes the authenticator, sessions and trusted devices", async () => {
  const { t, s, b, secret } = await withAuthenticator();
  const laptop = browser(t);
  await laptop.signIn();
  await laptop.post("/api/auth/two-factor/verify-totp", { code: await totp(secret), trustDevice: true });
  resetTwoFactor(t.db, "ME@x.dev");
  expect(await b.signedIn()).toBe(false);
  expect(t.db.select().from(twoFactor).all()).toHaveLength(0);
  expect(t.db.select().from(session).where(eq(session.userId, s.userId)).all()).toHaveLength(0);
  const trusted = and(like(verification.identifier, "trust-device-%"), eq(verification.value, s.userId));
  expect(t.db.select().from(verification).where(trusted).all()).toHaveLength(0);
  expect(actions(t)).toContain("user.two_factor_reset");
  expect(t.db.select().from(users).get()?.twoFactorEnabled).toBe(false);
  expect(() => resetTwoFactor(t.db, "me@x.dev")).toThrow("no authenticator");
  await b.signIn();
  expect(await b.signedIn()).toBe(true);
});
