import { describe, expect, test } from "bun:test";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { eq } from "drizzle-orm";
import { disableUser, setUserPassword } from "../src/admin";
import { auditLog, passkey, users, verification } from "../src/db/schema";
import { browser, fakeMailer, type Json, makeTestApp, seedUser, TEST_PASSWORD, type TestApp } from "./helpers";
import { softwarePasskey } from "./software-passkey";

type Browser = ReturnType<typeof browser>;
type Key = ReturnType<typeof softwarePasskey>;

const PASSWORD = { password: TEST_PASSWORD };

async function add(b: Browser, key: Key, proof: Json = PASSWORD) {
  const options = await b.post("/v1/me/passkeys/options", proof);
  if (options.status !== 200) return options;
  return b.post("/v1/me/passkeys", { response: key.create(options.body) });
}

async function signIn(b: Browser, key: Key) {
  const options = await b.get("/api/auth/passkey/generate-authenticate-options");
  return b.post("/api/auth/passkey/verify-authentication", { response: key.get(options.body) });
}

async function proofFrom(b: Browser, key: Key) {
  return { passkey: key.get((await b.post("/v1/me/passkeys/confirm-options")).body) };
}

async function withPasskey() {
  const mail = fakeMailer();
  const t = makeTestApp();
  const s = await seedUser(t, "me@x.dev");
  // Email is attached after seeding, so the seeded account needs no confirmation code.
  const app = makeTestApp({ db: t.db, config: t.config, mailer: mail.mailer });
  const b = browser(app, s.cookie);
  const key = softwarePasskey();
  expect((await add(b, key)).status).toBe(204);
  return { t: app, s, b, key, mail };
}

const audited = (t: TestApp, action: string) =>
  t.db
    .select()
    .from(auditLog)
    .all()
    .filter((r) => r.action === action);

const list = async (b: Browser) => (await b.get("/v1/me/passkeys")).body.passkeys as Json[];

describe("adding", () => {
  test("needs proof of identity, tells the owner, and shows up in the list", async () => {
    const { t, b, key, mail } = await withPasskey();
    expect((await b.get("/v1/me")).body.security).toMatchObject({ passkey: true, password: true });
    expect(await list(b)).toEqual([
      { id: expect.any(String), name: expect.any(String), createdAt: expect.any(String), lastUsedAt: null },
    ]);
    expect(mail.notices).toEqual([{ to: "me@x.dev", kind: "passkey_added" }]);
    expect(audited(t, "auth.passkey_add")).toHaveLength(1);
    expect(t.db.select().from(passkey).get()?.credentialID).toBe(key.id);

    expect((await b.post("/v1/me/passkeys/options")).status).toBe(400);
    expect((await b.post("/v1/me/passkeys/options", { password: "not-it" })).body.error).toMatchObject({
      code: "invalid_password",
    });
  });

  test("refuses the wrong site, a missing fingerprint or PIN, and a replayed answer", async () => {
    const t = makeTestApp();
    const b = browser(t, (await seedUser(t, "me@x.dev")).cookie);
    for (const bad of [
      softwarePasskey({ origin: "https://hush.evil.dev" }),
      softwarePasskey({ rpId: "evil.dev" }),
      softwarePasskey({ verified: false }),
    ]) {
      expect((await add(b, bad)).status).toBe(400);
    }
    const key = softwarePasskey();
    const response = key.create((await b.post("/v1/me/passkeys/options", PASSWORD)).body);
    expect((await b.post("/v1/me/passkeys", { response })).status).toBe(204);
    expect((await b.post("/v1/me/passkeys", { response })).status).toBe(400);
    expect((await b.post("/v1/me/passkeys", { response: { id: 1 } })).status).toBe(400);
    expect(await list(b)).toHaveLength(1);
  });

  test("the same passkey cannot belong to two accounts, and API tokens cannot touch passkeys", async () => {
    const { t, key } = await withPasskey();
    const them = await seedUser(makeTestApp({ db: t.db, config: { ...t.config, signupMode: "open" } }), "them@x.dev");
    expect((await add(browser(t, them.cookie), key)).status).toBe(409);
    const res = await t.app.request("/v1/me/passkeys", { headers: { authorization: `Bearer ${them.token}` } });
    expect(res.status).toBe(403);
  });
});

describe("signing in", () => {
  test("no email, no password, and it is remembered", async () => {
    const { t, key, mail } = await withPasskey();
    // An older account, so a new browser is worth an alert.
    t.db
      .update(users)
      .set({ createdAt: new Date(0) })
      .run();
    const b = browser(t);
    expect((await signIn(b, key)).status).toBe(200);
    expect(await b.signedIn()).toBe(true);
    expect((await list(b))[0]?.lastUsedAt).toEqual(expect.any(String));
    expect(JSON.parse(audited(t, "auth.login").at(-1)?.metadata ?? "{}")).toEqual({
      method: "passkey",
      newDevice: true,
    });
    expect(mail.alerts).toMatchObject([{ kind: "new_device" }]);
  });

  test("counts as both factors when an authenticator is on", async () => {
    const { t, b, key } = await withPasskey();
    const setup = await b.post("/api/auth/two-factor/enable", PASSWORD);
    const secret = new TextDecoder().decode(
      base32.decode(new URL(String(setup.body.totpURI)).searchParams.get("secret") ?? ""),
    );
    await b.post("/api/auth/two-factor/verify-totp", {
      code: await createOTP(secret, { digits: 6, period: 30 }).totp(),
    });
    const other = browser(t);
    expect((await other.signIn("me@x.dev")).body.twoFactorRedirect).toBe(true);
    expect(await other.signedIn()).toBe(false);
    expect((await signIn(other, key)).status).toBe(200);
    expect(await other.signedIn()).toBe(true);
  });

  test("refuses unknown passkeys, other sites, no fingerprint, another key's id, and disabled users", async () => {
    const { t, key, b } = await withPasskey();
    const stranger = softwarePasskey();
    expect((await signIn(browser(t), stranger)).status).toBe(401);

    const visitor = browser(t);
    const options = await visitor.get("/api/auth/passkey/generate-authenticate-options");
    const forged = { ...stranger.get(options.body), id: key.id, rawId: key.id };
    expect((await visitor.post("/api/auth/passkey/verify-authentication", { response: forged })).status).toBe(401);
    expect(audited(t, "auth.login_failed")).toMatchObject([{ target: "me@x.dev", actorType: "anonymous" }]);

    // A challenge works once, and only in the browser that asked for it.
    const fresh = await visitor.get("/api/auth/passkey/generate-authenticate-options");
    const answer = { response: key.get(fresh.body) };
    expect((await browser(t).post("/api/auth/passkey/verify-authentication", answer)).status).toBe(400);
    expect((await visitor.post("/api/auth/passkey/verify-authentication", answer)).status).toBe(200);
    expect((await visitor.post("/api/auth/passkey/verify-authentication", answer)).status).toBe(400);

    disableUser(t.db, "me@x.dev");
    const res = await signIn(browser(t), key);
    expect(res).toMatchObject({ status: 403, body: { error: { code: "user_disabled" } } });
    expect(await b.signedIn()).toBe(false);
  });

  test("the plugin's own management routes stay closed", async () => {
    const { b } = await withPasskey();
    for (const path of ["generate-register-options", "list-user-passkeys"]) {
      expect((await b.get(`/api/auth/passkey/${path}`)).status).toBe(404);
    }
    for (const path of ["verify-registration", "delete-passkey", "update-passkey"]) {
      expect((await b.post(`/api/auth/passkey/${path}`)).status).toBe(404);
    }
  });
});

describe("confirming a change", () => {
  test("replaces the password or code, once", async () => {
    const { b, s, key } = await withPasskey();
    const proof = await proofFrom(b, key);
    const token = { name: "ci", scope: "read" };
    expect((await b.post(`/v1/orgs/${s.orgSlug}/tokens`, { ...token, ...proof })).status).toBe(201);
    expect((await b.post(`/v1/orgs/${s.orgSlug}/tokens`, { ...token, ...proof })).body.error).toMatchObject({
      code: "invalid_passkey",
    });
  });

  test("does not accept a sign-in answer, or someone else's passkey", async () => {
    const { t, b, key } = await withPasskey();
    const options = await b.get("/api/auth/passkey/generate-authenticate-options");
    expect((await b.post("/v1/me/confirm-reveals", { passkey: key.get(options.body) })).status).toBe(403);

    const them = await seedUser(makeTestApp({ db: t.db, config: { ...t.config, signupMode: "open" } }), "them@x.dev");
    const theirs = browser(t, them.cookie);
    const theirKey = softwarePasskey();
    await add(theirs, theirKey);
    const mine = (await b.post("/v1/me/passkeys/confirm-options")).body;
    expect((await b.post("/v1/me/confirm-reveals", { passkey: theirKey.get(mine) })).status).toBe(403);
  });

  test("Better Auth steps take it too, and still want the password they need", async () => {
    const { b, key } = await withPasskey();
    const change = { currentPassword: "wrong", newPassword: "another-long-password" };
    expect((await b.post("/api/auth/change-password", { ...change, ...(await proofFrom(b, key)) })).status).toBe(400);
    const right = { ...change, currentPassword: TEST_PASSWORD, ...(await proofFrom(b, key)) };
    expect((await b.post("/api/auth/change-password", right)).status).toBe(200);
  });
});

describe("removing", () => {
  test("needs proof, only reaches your own, and the passkey stops working", async () => {
    const { t, b, key, mail } = await withPasskey();
    const id = (await list(b))[0]?.id;
    expect((await b.post(`/v1/me/passkeys/${id}/remove`)).status).toBe(400);
    const them = await seedUser(makeTestApp({ db: t.db, config: { ...t.config, signupMode: "open" } }), "them@x.dev");
    expect((await browser(t, them.cookie).post(`/v1/me/passkeys/${id}/remove`, PASSWORD)).status).toBe(404);

    expect((await b.post(`/v1/me/passkeys/${id}/remove`, await proofFrom(b, key))).status).toBe(204);
    expect(mail.notices.at(-1)).toEqual({ to: "me@x.dev", kind: "passkey_removed" });
    expect(audited(t, "auth.passkey_remove")).toHaveLength(1);
    expect((await signIn(browser(t), key)).status).toBe(401);
  });

  test("recovering an account removes every passkey", async () => {
    const { t, key, mail } = await withPasskey();
    await browser(t).post("/api/auth/email-otp/request-password-reset", { email: "me@x.dev" });
    const reset = { email: "me@x.dev", otp: mail.lastCode(), password: "a-brand-new-password" };
    expect((await browser(t).post("/api/auth/email-otp/reset-password", reset)).status).toBe(200);
    expect((await signIn(browser(t), key)).status).toBe(401);

    const again = await withPasskey();
    await setUserPassword(again.t.db, again.t.auth, "me@x.dev", "set-by-the-operator");
    expect(again.t.db.select().from(passkey).all()).toHaveLength(0);
  });
});

test("an expired challenge is refused", async () => {
  const { t, b, key } = await withPasskey();
  const proof = await proofFrom(b, key);
  expect((await b.post("/v1/me/confirm-reveals", proof)).status).toBe(204);
  const late = await proofFrom(b, key);
  t.db
    .update(verification)
    .set({ expiresAt: new Date(0) })
    .where(eq(verification.identifier, `passkey-confirm-${t.db.select().from(users).get()?.id}`))
    .run();
  expect((await b.post("/v1/me/confirm-reveals", late)).status).toBe(403);
});
