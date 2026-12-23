import { describe, expect, setSystemTime, test } from "bun:test";
import { LIMITS, type TokenCreateResponse } from "@hush/shared";
import { eq } from "drizzle-orm";
import { apiTokens, auditLog, users } from "../src/db/schema";
import { describeDevice, networkOf } from "../src/services/alerts";
import { createProject } from "../src/services/projects";
import { upsertSecrets } from "../src/services/secrets";
import { browser, fakeMailer, makeTestApp, proxyHeaders, seedUser, TEST_PASSWORD } from "./helpers";

const HOUR = 3_600_000;
const CHROME_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

/** A user with a project of `secrets` keys per environment. The account is old enough to get sign-in alerts. */
async function setup(secrets = 1) {
  const mail = fakeMailer();
  const t = makeTestApp({ config: { signupMode: "open" } });
  // Sign-up without email, so the seeded user is signed in at once. Alerts still go to the fake mailer.
  const withMail = makeTestApp({ db: t.db, config: t.config, mailer: mail.mailer });
  const s = await seedUser(t, "me@x.dev");
  t.db
    .update(users)
    .set({ createdAt: new Date(Date.now() - HOUR) })
    .run();
  const p = createProject(t.db, { orgId: s.orgId, slug: "app", name: "App", createdBy: s.userId });
  const values = Object.fromEntries(Array.from({ length: secrets }, (_, i) => [`KEY_${i}`, `v${i}`]));
  for (const env of Object.values(p.environments)) {
    const ref = { orgId: s.orgId, projectId: p.projectId, environmentId: env as string };
    upsertSecrets(t.db, t.config.masterKeys, ref, values, { type: "user", id: s.userId, name: "me" });
  }
  const audited = (action: string) => t.db.select().from(auditLog).where(eq(auditLog.action, action)).all();
  const as =
    (ip: string, token = s.token) =>
    (path: string) =>
      withMail.app.request(`/v1/orgs/${s.orgSlug}${path}`, {
        headers: { ...proxyHeaders({ "x-hush-client-ip": ip }), authorization: `Bearer ${token}` },
      });
  return {
    t: withMail,
    signUpApp: t,
    s,
    mail,
    audited,
    as,
    tokens: `/v1/orgs/${s.orgSlug}/tokens`,
    envs: p.environments,
  };
}

describe("new device", () => {
  test("alerts for a browser that never signed in, not for one that did", async () => {
    const { t, mail, audited } = await setup();
    const mine = browser(t);
    await mine.signIn("me@x.dev");
    expect(mail.alerts).toHaveLength(1);
    expect(mail.alerts[0]).toMatchObject({ to: "me@x.dev", kind: "new_device" });
    await mine.post("/api/auth/sign-out");
    await mine.signIn("me@x.dev");
    expect(mail.alerts).toHaveLength(1);

    await browser(t).signIn("me@x.dev");
    expect(mail.alerts).toHaveLength(2);
    expect(audited("auth.login").map((r) => r.metadata?.includes("newDevice"))).toEqual([true, false, true]);
  });

  test("a made-up device cookie does not count, and a wrong password sends nothing", async () => {
    const { t, mail } = await setup();
    await browser(t).signIn("me@x.dev", "wrong-password-123");
    expect(mail.alerts).toHaveLength(0);
    await browser(t, "hush.device=abc.def").signIn("me@x.dev");
    expect(mail.alerts).toHaveLength(1);
  });

  test("a second user on a known browser is still new", async () => {
    const { t, mail, signUpApp } = await setup();
    await seedUser(signUpApp, "other@x.dev");
    t.db
      .update(users)
      .set({ createdAt: new Date(Date.now() - HOUR) })
      .run();
    const b = browser(t);
    await b.signIn("me@x.dev");
    await b.signIn("other@x.dev");
    await b.signIn("me@x.dev");
    expect(mail.alerts.map((a) => a.to)).toEqual(["me@x.dev", "other@x.dev"]);
  });

  test("changing the password forgets every device but this one", async () => {
    const { t, mail } = await setup();
    const [mine, other] = [browser(t), browser(t)];
    await mine.signIn("me@x.dev");
    await other.signIn("me@x.dev");
    const next = `${TEST_PASSWORD}-2`;
    const res = await mine.post("/api/auth/change-password", { currentPassword: TEST_PASSWORD, newPassword: next });
    expect(res.status).toBe(200);
    await mine.signIn("me@x.dev", next);
    expect(mail.alerts).toHaveLength(2);
    await other.signIn("me@x.dev", next);
    expect(mail.alerts).toHaveLength(3);
  });

  test("no alert right after signing up", async () => {
    const { t, mail } = await setup();
    t.db.update(users).set({ createdAt: new Date() }).run();
    await browser(t).signIn("me@x.dev");
    expect(mail.alerts).toHaveLength(0);
  });
});

describe("tokens", () => {
  test("creating one tells its owner", async () => {
    const { t, s, mail, tokens } = await setup();
    const b = browser(t, s.cookie);
    await b.post(tokens, { name: "ci", scope: "read", project: "app", env: "prod", password: TEST_PASSWORD });
    expect(mail.alerts).toHaveLength(1);
    expect(mail.alerts[0]).toMatchObject({ kind: "token_created", details: { scope: "read", limit: "app/prod" } });
    // A failed attempt created nothing.
    await b.post(tokens, { name: "ci", scope: "read", password: "wrong-password-123" });
    expect(mail.alerts).toHaveLength(1);
  });

  test("a new network alerts once; the first use and addresses nearby do not", async () => {
    const { mail, audited, as } = await setup();
    await as("203.0.113.9")("/projects");
    await as("203.0.200.1")("/projects");
    expect(mail.alerts).toHaveLength(0);
    await as("198.51.100.7")("/projects");
    await as("198.51.100.7")("/projects");
    await as("203.0.113.9")("/projects");
    expect(mail.alerts).toHaveLength(1);
    expect(mail.alerts[0]).toMatchObject({ kind: "token_new_network", details: { ip: "198.51.100.7" } });
    expect(audited("token.new_network")).toHaveLength(1);
  });

  test("a token in use before alerts existed is compared with its last address", async () => {
    const { t, mail, as } = await setup();
    t.db.update(apiTokens).set({ lastUsedIp: "203.0.113.9", lastUsedAt: new Date() }).run();
    await as("198.51.100.7")("/projects");
    expect(mail.alerts).toHaveLength(1);
    await as("203.0.113.10")("/projects");
    expect(mail.alerts).toHaveLength(1);
  });

  test("emails stop after 5 a day per token, the audit log does not", async () => {
    const { mail, audited, as } = await setup();
    for (let i = 1; i <= 9; i++) await as(`${i}.1.1.1`)("/projects");
    expect(mail.alerts).toHaveLength(5);
    expect(audited("token.new_network")).toHaveLength(8);
  });

  test("reading many secrets or environments alerts but never blocks", async () => {
    const { mail, audited, as } = await setup(12);
    const get = as("203.0.113.9");
    for (let i = 0; i < 12; i++) expect((await get(`/projects/app/envs/dev/secrets/KEY_${i}`)).status).toBe(200);
    expect(mail.alerts).toHaveLength(1);
    expect(mail.alerts[0]).toMatchObject({ kind: "token_bulk_read", details: { count: 10, of: "secrets" } });
    expect(audited("token.bulk_read")).toHaveLength(1);
  });

  test("exporting one environment again and again is normal", async () => {
    const { mail, as } = await setup(12);
    for (let i = 0; i < 12; i++) expect((await as("203.0.113.9")("/projects/app/envs/prod/export")).status).toBe(200);
    expect(mail.alerts).toHaveLength(0);
  });

  test("turning alerts off needs a signed-in user and proof", async () => {
    const { t, s, mail, tokens, as, audited } = await setup();
    const patch = async (body: object, headers: Record<string, string> = { cookie: s.cookie }) =>
      (
        await t.app.request(`${tokens}/${s.tokenId}`, {
          method: "PATCH",
          headers: proxyHeaders(headers),
          body: JSON.stringify(body),
        })
      ).status;
    expect(await patch({ alerts: false }, { authorization: `Bearer ${s.token}` })).toBe(403);
    expect(await patch({ alerts: false })).toBe(400);
    expect(await patch({ alerts: false, password: "wrong-password-123" })).toBe(403);
    expect(t.db.select().from(apiTokens).get()?.alerts).toBe(true);
    expect(await patch({ alerts: false, password: TEST_PASSWORD })).toBe(204);

    await as("203.0.113.9")("/projects");
    await as("198.51.100.7")("/projects");
    expect(mail.alerts).toHaveLength(0);
    expect(await patch({ alerts: true })).toBe(204);
    await as("192.0.2.1")("/projects");
    expect(mail.alerts).toHaveLength(1);
    expect(audited("token.update")).toHaveLength(2);
  });

  test("a token cannot mint one with alerts off", async () => {
    const { t, s, tokens } = await setup();
    const mint = (body: object) =>
      t.app.request(tokens, {
        method: "POST",
        headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json" },
        body: JSON.stringify({ name: "x", scope: "read", ...body }),
      });
    expect((await mint({ alerts: false })).status).toBe(403);
    const ok = await mint({});
    expect(((await ok.json()) as TokenCreateResponse).meta.alerts).toBe(true);
  });
});

describe("opening many secrets in the dashboard", () => {
  test("asks for proof after the limit, then lets this session go on for a while", async () => {
    const { t, s } = await setup(LIMITS.revealsBeforeConfirm + 5);
    const [b, thief] = [browser(t, s.cookie), browser(t)];
    await thief.signIn("me@x.dev");
    const path = (i: number, env = "dev") => `/v1/orgs/${s.orgSlug}/projects/app/envs/${env}/secrets/KEY_${i}`;
    try {
      for (let i = 0; i < LIMITS.revealsBeforeConfirm; i++) expect((await b.get(path(i))).status).toBe(200);
      const blocked = await b.get(path(10));
      expect(blocked).toMatchObject({ status: 403, body: { error: { code: "confirm_required" } } });
      expect(JSON.stringify(blocked.body)).not.toContain("v10");
      expect((await b.get(path(0))).status).toBe(200);
      // Same key elsewhere is a different secret, an export is all of them, and other sessions share the count.
      expect((await b.get(path(0, "prod"))).status).toBe(403);
      expect((await b.get(`/v1/orgs/${s.orgSlug}/projects/app/envs/dev/export`)).status).toBe(403);
      expect((await thief.get(path(11))).status).toBe(403);

      expect((await b.post("/v1/me/confirm-reveals", {})).status).toBe(400);
      expect((await b.post("/v1/me/confirm-reveals", { password: "wrong-password-123" })).status).toBe(403);
      expect((await b.get(path(10))).status).toBe(403);
      expect((await b.post("/v1/me/confirm-reveals", { password: TEST_PASSWORD })).status).toBe(204);
      for (let i = 0; i < 15; i++) expect((await b.get(path(i))).status).toBe(200);

      // The pass ends, and counting starts again.
      setSystemTime(new Date(Date.now() + HOUR));
      for (let i = 0; i < LIMITS.revealsBeforeConfirm; i++) await b.get(path(i));
      expect((await b.get(path(14))).status).toBe(403);
      setSystemTime(new Date(Date.now() + 24 * HOUR));
      expect((await b.get(path(14))).status).toBe(200);
    } finally {
      setSystemTime();
    }
  });

  test("a refused secret is not logged as opened", async () => {
    const { t, s, audited } = await setup(LIMITS.revealsBeforeConfirm + 1);
    const b = browser(t, s.cookie);
    for (let i = 0; i <= LIMITS.revealsBeforeConfirm; i++) {
      await b.get(`/v1/orgs/${s.orgSlug}/projects/app/envs/dev/secrets/KEY_${i}`);
    }
    expect(audited("secret.reveal")).toHaveLength(LIMITS.revealsBeforeConfirm);
  });
});

test("networkOf groups nearby addresses", () => {
  expect(networkOf("203.0.113.9")).toBe("203.0.0.0/16");
  expect(networkOf("::ffff:203.0.113.9")).toBe("203.0.0.0/16");
  expect(networkOf("2409:4000:12::1")).toBe("2409:4000::/32");
  expect(networkOf("2001:0db8::1")).toBe(networkOf("2001:db8:ffff::2"));
  expect(networkOf("2001::1")).toBe("2001:0::/32");
  expect(networkOf("")).toBeNull();
  expect(networkOf("<b>1.2.3.4</b>")).toBeNull();
});

test("describeDevice only returns words it knows", () => {
  expect(describeDevice(CHROME_MAC)).toBe("Chrome on macOS");
  expect(describeDevice(`${CHROME_MAC} Edg/142.0`)).toBe("Edge on macOS");
  expect(
    describeDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) Version/26.1 Mobile/15E148 Safari/604.1"),
  ).toBe("Safari on iOS");
  expect(describeDevice("<a href=//evil.example>Click</a>")).toBe("An unknown browser");
  expect(describeDevice(null)).toBe("An unknown browser");
});
