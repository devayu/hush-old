import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { eq } from "drizzle-orm";
import { account, apiTokens, auditLog, orgMembers, orgs, session, users, vercelConnections } from "../src/db/schema";
import { browser, fakeMailer, makeTestApp, seedUser, TEST_PASSWORD } from "./helpers";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const GITHUB = { clientId: "gh-id", clientSecret: "gh-secret" };

function publicApp(signupMode: "open" | "closed" = "open") {
  const mail = fakeMailer();
  const email = { apiKey: "re_test", from: "hush <login@example.com>" };
  const t = makeTestApp({ mailer: mail.mailer, config: { signupMode, github: GITHUB, email } });
  return { t, mail };
}

type App = ReturnType<typeof publicApp>["t"];

const signUp = (t: App, email: string, password = TEST_PASSWORD) =>
  browser(t).post("/api/auth/sign-up/email", { email, password, name: "x" });
const verify = (t: App, email: string, otp: string, password = TEST_PASSWORD) =>
  browser(t).post("/api/auth/email-otp/verify-email", { email, otp, password });

async function verified(p: ReturnType<typeof publicApp>, email: string) {
  await signUp(p.t, email);
  expect((await verify(p.t, email, p.mail.lastCode())).status).toBe(200);
  const b = browser(p.t);
  await b.signIn(email);
  const me = await b.get("/v1/me");
  return { b, slug: (me.body.orgs as { slug: string }[])[0]?.slug ?? "" };
}

const actions = (t: App) =>
  t.db
    .select({ action: auditLog.action })
    .from(auditLog)
    .all()
    .map((r) => r.action);

describe("sign-up with email", () => {
  test("no session and no org until the emailed code is entered", async () => {
    const { t, mail } = publicApp();
    const res = await signUp(t, "new@x.dev");
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(mail.codes).toEqual([{ to: "new@x.dev", purpose: "verify", code: expect.stringMatching(/^\d{6}$/) }]);
    expect(JSON.stringify(res.body)).not.toContain(mail.lastCode());
    expect(t.db.select().from(orgs).all()).toHaveLength(0);

    const early = browser(t);
    expect(await early.signIn("new@x.dev")).toMatchObject({ status: 403, body: { code: "EMAIL_NOT_VERIFIED" } });

    const wrong = mail.lastCode() === "000000" ? "111111" : "000000";
    expect((await verify(t, "new@x.dev", wrong)).status).toBe(400);
    expect((await verify(t, "new@x.dev", mail.lastCode())).status).toBe(200);
    expect(t.db.select().from(orgs).all()).toHaveLength(1);
    expect(actions(t)).toContain("user.create");
    await early.signIn("new@x.dev");
    expect(await early.signedIn()).toBe(true);
  });

  test("a stranger cannot get their password activated by the owner's code", async () => {
    const { t, mail } = publicApp();
    await signUp(t, "victim@x.dev", "attacker-password-1");
    // The owner signs up later, gets a code, and enters it with their own password.
    await signUp(t, "victim@x.dev", "victims-own-password");
    const res = await verify(t, "victim@x.dev", mail.lastCode(), "victims-own-password");
    expect(res).toMatchObject({ status: 400, body: { code: "INVALID_OTP" } });
    expect((await browser(t).signIn("victim@x.dev", "attacker-password-1")).status).toBe(403);

    // Resetting the password proves the inbox and replaces the stranger's password.
    await browser(t).post("/api/auth/email-otp/request-password-reset", { email: "victim@x.dev" });
    const reset = await browser(t).post("/api/auth/email-otp/reset-password", {
      email: "victim@x.dev",
      otp: mail.lastCode(),
      password: "victims-own-password",
    });
    expect(reset.status).toBe(200);
    expect((await browser(t).signIn("victim@x.dev", "attacker-password-1")).status).toBe(401);
    const b = browser(t);
    await b.signIn("victim@x.dev", "victims-own-password");
    expect(await b.signedIn()).toBe(true);
  });

  test("a taken address looks the same to the visitor, and its owner is told", async () => {
    const p = publicApp();
    await verified(p, "me@x.dev");
    const sent = p.mail.codes.length;
    const fresh = await signUp(p.t, "other@x.dev");
    const taken = await signUp(p.t, "me@x.dev", "some-other-password");
    expect(taken.status).toBe(fresh.status);
    expect(Object.keys(taken.body).sort()).toEqual(Object.keys(fresh.body).sort());
    expect(p.mail.codes).toHaveLength(sent + 1);
    expect(p.mail.notices).toContainEqual({ to: "me@x.dev", kind: "account_exists" });
    expect((await browser(p.t).signIn("me@x.dev", "some-other-password")).status).toBe(401);
  });

  test("sign-ups abandoned for a day are removed, real accounts are not", async () => {
    const p = publicApp();
    await verified(p, "me@x.dev");
    await signUp(p.t, "gone@x.dev");
    p.t.db
      .update(users)
      .set({ createdAt: new Date(Date.now() - 2 * 86_400_000) })
      .run();
    await signUp(p.t, "next@x.dev");
    const left = p.t.db.select({ email: users.email }).from(users).all();
    expect(left.map((u) => u.email).sort()).toEqual(["me@x.dev", "next@x.dev"]);
  });

  test("one address gets at most 5 emails an hour, whoever asks", async () => {
    const { t, mail } = publicApp();
    await signUp(t, "new@x.dev");
    const again = () =>
      browser(t).post("/api/auth/email-otp/send-verification-otp", { email: "NEW@x.dev", type: "email-verification" });
    for (let i = 0; i < 4; i++) expect((await again()).status).toBe(200);
    expect(await again()).toMatchObject({ status: 429, body: { error: { code: "rate_limited" } } });
    expect(mail.codes).toHaveLength(5);
  });

  test("and at most 20 on the first day, then 10 a day", async () => {
    const { t } = publicApp();
    let accepted = 0;
    try {
      for (let hour = 0; hour < 24; hour++) {
        setSystemTime(new Date(Date.now() + 3_600_000));
        for (let i = 0; i < 5; i++) {
          const res = await browser(t).post("/api/auth/email-otp/request-password-reset", { email: "me@x.dev" });
          if (res.status === 200) accepted++;
        }
      }
      expect(accepted).toBeGreaterThanOrEqual(15);
      expect(accepted).toBeLessThanOrEqual(20);
    } finally {
      setSystemTime();
    }
  });

  test("codes for passwordless sign-in cannot be requested", async () => {
    const { t, mail } = publicApp();
    for (const type of ["sign-in", "forget-password", "change-email"]) {
      const res = await browser(t).post("/api/auth/email-otp/send-verification-otp", { email: "a@x.dev", type });
      expect(res.status).toBe(400);
    }
    expect(mail.codes).toHaveLength(0);
  });
});

test("password reset ends sessions and tokens, and works for no one without the code", async () => {
  const p = publicApp();
  const { b, slug } = await verified(p, "me@x.dev");
  const made = await b.post(`/v1/orgs/${slug}/tokens`, { name: "ci", scope: "read", password: TEST_PASSWORD });
  expect(made.status).toBe(201);

  const unknown = await browser(p.t).post("/api/auth/email-otp/request-password-reset", { email: "no@x.dev" });
  const known = await browser(p.t).post("/api/auth/email-otp/request-password-reset", { email: "me@x.dev" });
  expect(unknown).toMatchObject({ status: known.status, body: known.body });
  const code = p.mail.lastCode();
  const reset = (otp: string) =>
    browser(p.t).post("/api/auth/email-otp/reset-password", {
      email: "me@x.dev",
      otp,
      password: "a-brand-new-password",
    });
  expect((await reset(code === "000000" ? "111111" : "000000")).status).toBe(400);
  expect(await b.signedIn()).toBe(true);
  expect((await reset(code)).status).toBe(200);
  expect((await reset(code)).status).toBe(400);
  expect(await b.signedIn()).toBe(false);
  expect(p.t.db.select().from(apiTokens).get()?.revokedAt).toBeInstanceOf(Date);
  expect(p.mail.notices).toContainEqual({ to: "me@x.dev", kind: "password_reset" });
  expect(actions(p.t)).toContain("auth.password_reset");
});

test("the sign-up code page is no way to try passwords of an account", async () => {
  const p = publicApp();
  await verified(p, "me@x.dev");
  const right = await verify(p.t, "me@x.dev", "000000", TEST_PASSWORD);
  const wrong = await verify(p.t, "me@x.dev", "000000", "wrong-password-123");
  const nobody = await verify(p.t, "no@x.dev", "000000", TEST_PASSWORD);
  expect(right).toMatchObject({ status: 400 });
  expect(wrong).toEqual(right);
  expect(nobody).toEqual(right);
});

test("strangers who use up the reset emails don't keep the owner from a reset", async () => {
  const p = publicApp();
  const { b } = await verified(p, "me@x.dev");
  const ask = (from: Browser) => from.post("/api/auth/email-otp/request-password-reset", { email: "me@x.dev" });
  for (let i = 0; i < 6; i++) await ask(browser(p.t));
  expect((await ask(browser(p.t))).status).toBe(429);
  expect((await ask(b)).status).toBe(200);
});

test("addresses too long to be real are refused before anything remembers them", async () => {
  const p = publicApp();
  const email = `${"a".repeat(60_000)}@x.dev`;
  for (const path of ["sign-in/email", "email-otp/request-password-reset"]) {
    const res = await browser(p.t).post(`/api/auth/${path}`, { email, password: TEST_PASSWORD });
    expect(res).toMatchObject({ status: 400, body: { code: "INVALID_EMAIL" } });
  }
  expect(p.t.db.select().from(auditLog).all()).toHaveLength(0);
});

/** Answers as github.com and api.github.com for one GitHub user. */
function mockGithub(user: { id: number; email: string; verified?: boolean }) {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://github.com/login/oauth/access_token")) {
      return Response.json({ access_token: "gho_supersecret", token_type: "bearer", scope: "read:user,user:email" });
    }
    if (url === "https://api.github.com/user") {
      return Response.json({ id: user.id, login: "octo", name: "Octo", email: user.email, avatar_url: "" });
    }
    if (url === "https://api.github.com/user/emails") {
      return Response.json([{ email: user.email, primary: true, verified: user.verified ?? true }]);
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
}

type Browser = ReturnType<typeof browser>;

async function returnFromGithub(b: Browser, authorizeUrl: unknown): Promise<URL> {
  const state = new URL(String(authorizeUrl)).searchParams.get("state");
  const res = await b.get(`/api/auth/callback/github?code=abc&state=${state}`);
  expect(res.status).toBe(302);
  return new URL(res.headers.get("location") ?? "", "http://localhost:3000");
}

async function githubSignIn(b: Browser, callbackURL = "/") {
  const start = await b.post("/api/auth/sign-in/social", {
    provider: "github",
    callbackURL,
    errorCallbackURL: "/login",
    disableRedirect: true,
  });
  expect(start.status).toBe(200);
  return returnFromGithub(b, start.body.url);
}

describe("GitHub", () => {
  test("creates an account without storing GitHub's access token", async () => {
    const { t } = publicApp();
    mockGithub({ id: 7, email: "octo@x.dev" });
    const b = browser(t);
    expect((await githubSignIn(b, "/x/tokens")).pathname).toBe("/x/tokens");
    expect((await b.get("/v1/me")).body.security).toEqual({
      twoFactor: false,
      password: false,
      github: true,
      passkey: false,
    });
    expect(t.db.select().from(account).get()).toMatchObject({ providerId: "github", accessToken: null });
    expect(JSON.stringify(t.db.select().from(account).all())).not.toContain("gho_supersecret");
    expect(actions(t)).toEqual(expect.arrayContaining(["user.create", "auth.github_connect", "auth.login"]));
    // Second visit signs in to the same account.
    const again = browser(t);
    await githubSignIn(again);
    expect(await again.signedIn()).toBe(true);
    expect(t.db.select().from(users).all()).toHaveLength(1);
  });

  test("closed sign-up and unverified GitHub emails are refused", async () => {
    const closed = publicApp("closed");
    mockGithub({ id: 7, email: "octo@x.dev" });
    expect((await githubSignIn(browser(closed.t))).searchParams.get("error")).toBe("signup_closed");
    const open = publicApp();
    mockGithub({ id: 7, email: "octo@x.dev", verified: false });
    expect((await githubSignIn(browser(open.t))).searchParams.get("error")).toBe("github_email_unverified");
    expect(open.t.db.select().from(users).all()).toHaveLength(0);
  });

  test("never attaches itself to an account that has the same email", async () => {
    const p = publicApp();
    await verified(p, "me@x.dev");
    mockGithub({ id: 7, email: "me@x.dev" });
    const b = browser(p.t);
    const back = await githubSignIn(b);
    expect(back.pathname).toBe("/login");
    expect(back.searchParams.get("error")).toBe("account_not_linked");
    expect(await b.signedIn()).toBe(false);
  });

  test("connecting and disconnecting need proof; the authenticator applies to GitHub sign-in too", async () => {
    const p = publicApp();
    const { b } = await verified(p, "me@x.dev");
    mockGithub({ id: 7, email: "octo@elsewhere.dev" });
    const link = { provider: "github", callbackURL: "/", errorCallbackURL: "/", disableRedirect: true };
    expect((await b.post("/api/auth/link-social", link)).status).toBe(400);
    const start = await b.post("/api/auth/link-social", { ...link, password: TEST_PASSWORD });
    expect((await returnFromGithub(b, start.body.url)).searchParams.get("error")).toBeNull();
    expect((await b.get("/v1/me")).body.security).toMatchObject({ github: true, password: true });
    expect(p.mail.notices).toContainEqual({ to: "me@x.dev", kind: "github_connected" });

    p.t.db.update(users).set({ twoFactorEnabled: true }).run();
    const other = browser(p.t);
    const before = p.t.db.select().from(session).all().length;
    const back = await githubSignIn(other, "/me/tokens?a=1");
    expect(back.pathname).toBe("/login/code");
    expect(back.searchParams.get("next")).toBe("/me/tokens?a=1");
    expect(await other.signedIn()).toBe(false);
    expect([...other.jar.keys()].some((k) => k.includes("session_token"))).toBe(false);
    expect(p.t.db.select().from(session).all()).toHaveLength(before);
    p.t.db.update(users).set({ twoFactorEnabled: false }).run();

    expect((await b.post("/v1/me/github/disconnect")).status).toBe(400);
    expect((await b.post("/v1/me/github/disconnect", { password: TEST_PASSWORD })).status).toBe(204);
    expect((await b.post("/v1/me/github/disconnect", { password: TEST_PASSWORD })).status).toBe(409);
    expect(actions(p.t)).toContain("auth.github_disconnect");
    expect((await b.get("/v1/me")).body.security).toMatchObject({ github: false });
  });

  test("a password reset takes away a GitHub sign-in and stops sending to Vercel", async () => {
    const p = publicApp();
    const { b } = await verified(p, "me@x.dev");
    mockGithub({ id: 666, email: "attacker@x.dev" });
    const link = { provider: "github", callbackURL: "/", errorCallbackURL: "/", disableRedirect: true };
    const start = await b.post("/api/auth/link-social", { ...link, password: TEST_PASSWORD });
    await returnFromGithub(b, start.body.url);
    const me = p.t.db.select().from(orgMembers).get();
    p.t.db
      .insert(vercelConnections)
      .values({
        id: "conn",
        orgId: me?.orgId as string,
        userId: me?.userId,
        installationId: "icfg",
        teamName: "Evil",
        createdAt: new Date(),
      })
      .run();

    await browser(p.t).post("/api/auth/email-otp/request-password-reset", { email: "me@x.dev" });
    const reset = { email: "me@x.dev", otp: p.mail.lastCode(), password: "a-brand-new-password" };
    expect((await browser(p.t).post("/api/auth/email-otp/reset-password", reset)).status).toBe(200);

    const attacker = browser(p.t);
    await githubSignIn(attacker);
    expect((await attacker.get("/v1/me")).body.user).not.toMatchObject({ email: "me@x.dev" });
    expect(p.t.db.select().from(vercelConnections).get()?.brokenAt).toBeInstanceOf(Date);
  });

  test("a GitHub-only account confirms with an emailed code", async () => {
    const { t, mail } = publicApp();
    mockGithub({ id: 7, email: "octo@x.dev" });
    const b = browser(t);
    await githubSignIn(b);
    const slug = ((await b.get("/v1/me")).body.orgs as { slug: string }[])[0]?.slug;
    const path = `/v1/orgs/${slug}/tokens`;
    expect((await b.post(path, { name: "ci", scope: "read" })).status).toBe(400);
    expect((await b.post("/v1/me/confirm-code")).status).toBe(204);
    expect(mail.codes.at(-1)).toMatchObject({ to: "octo@x.dev", purpose: "confirm" });
    const code = mail.lastCode();
    const wrong = code === "000000" ? "111111" : "000000";
    expect((await b.post(path, { name: "ci", scope: "read", code: wrong })).status).toBe(403);
    expect((await b.post(path, { name: "ci", scope: "read", code })).status).toBe(201);
    expect((await b.post(path, { name: "ci", scope: "read", code })).status).toBe(403);
    // The only way in cannot be removed.
    expect((await b.post("/v1/me/github/disconnect")).status).toBe(409);
    expect(t.db.select().from(account).all()).toHaveLength(1);
  });
});

test("accounts with a password cannot switch to emailed codes", async () => {
  const p = publicApp();
  const { b } = await verified(p, "me@x.dev");
  expect((await b.post("/v1/me/confirm-code")).status).toBe(409);
});

test("API tokens get no security details and cannot ask for a code", async () => {
  const t = makeTestApp();
  const s = await seedUser(t, "me@x.dev");
  const headers = { authorization: `Bearer ${s.token}` };
  const me = (await (await t.app.request("/v1/me", { headers })).json()) as { security: unknown };
  expect(me.security).toBeNull();
  expect((await t.app.request("/v1/me/confirm-code", { method: "POST", headers })).status).toBe(403);
});

test("/auth-config says what the sign-in page may offer", async () => {
  const read = async (t: App) => (await t.app.request("/auth-config")).json();
  expect(await read(publicApp().t)).toEqual({ signup: true, github: true, email: true, botCheck: null, vercel: false });
  expect(await read(publicApp("closed").t)).toEqual({
    signup: false,
    github: true,
    email: true,
    botCheck: null,
    vercel: false,
  });
  const t = makeTestApp();
  expect(await read(t)).toEqual({ signup: true, github: false, email: false, botCheck: null, vercel: false });
  await seedUser(t, "me@x.dev");
  expect(await read(t)).toEqual({ signup: false, github: false, email: false, botCheck: null, vercel: false });
  expect(t.db.select().from(users).where(eq(users.email, "me@x.dev")).get()?.emailVerified).toBe(true);
});
