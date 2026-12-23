import { afterEach, describe, expect, test } from "bun:test";
import { LIMITS } from "@hush/shared";
import { apiTokens, environments, projects, secrets, users } from "../src/db/schema";
import { newId } from "../src/ids";
import { TokenBucketLimiter } from "../src/middleware/rateLimit";
import { reserveStorage } from "../src/services/quota";
import { browser, fakeMailer, makeTestApp, seedUser, TEST_PASSWORD } from "./helpers";

async function setup(opts: Parameters<typeof makeTestApp>[0] = {}) {
  const t = makeTestApp(opts);
  const s = await seedUser(t, "me@x.dev");
  const b = browser(t, s.cookie);
  await b.post(`/v1/orgs/${s.orgSlug}/projects`, { slug: "app", name: "App" });
  return { t, s, b, base: `/v1/orgs/${s.orgSlug}` };
}
const message = (r: { body: Record<string, unknown> }) => (r.body.error as { message: string }).message;

describe("caps", () => {
  test("projects, and deleting one makes room", async () => {
    const { t, s, b, base } = await setup();
    const now = new Date();
    for (let i = 1; i < LIMITS.projectsPerOrg; i++) {
      const row = { id: newId(), orgId: s.orgId, slug: `p${i}`, name: "p", createdBy: s.userId };
      t.db
        .insert(projects)
        .values({ ...row, createdAt: now, updatedAt: now, secretsUpdatedAt: now })
        .run();
    }
    const over = await b.post(`${base}/projects`, { slug: "more", name: "More" });
    expect(over.status).toBe(400);
    expect(message(over)).toBe("You can have 100 projects. Delete one first.");
    await t.app.request(`${base}/projects/p1`, { method: "DELETE", headers: { authorization: `Bearer ${s.token}` } });
    expect((await b.post(`${base}/projects`, { slug: "more", name: "More" })).status).toBe(201);
  });

  test("environments and tokens", async () => {
    const { t, s, b, base } = await setup();
    const projectId = t.db.select().from(projects).get()?.id ?? "";
    for (let i = 3; i < LIMITS.environmentsPerProject; i++) {
      const row = { id: newId(), orgId: s.orgId, projectId, slug: `e${i}`, name: "e", position: i };
      t.db
        .insert(environments)
        .values({ ...row, createdAt: new Date() })
        .run();
    }
    expect((await b.post(`${base}/projects/app/envs`, { slug: "more", name: "More" })).status).toBe(400);

    // The seeded token is the first one.
    for (let i = 1; i < LIMITS.tokensPerOrg; i++) {
      const row = { id: newId(), orgId: s.orgId, userId: s.userId, name: "t", tokenHash: `h${i}`, displayPrefix: "x" };
      t.db
        .insert(apiTokens)
        .values({ ...row, scope: "read", createdAt: new Date() })
        .run();
    }
    const token = { name: "ci", scope: "read", password: TEST_PASSWORD };
    expect(message(await b.post(`${base}/tokens`, token))).toBe("You can have 100 API tokens. Revoke one first.");
    t.db.update(apiTokens).set({ revokedAt: new Date() }).run();
    expect((await b.post(`${base}/tokens`, token)).status).toBe(201);
  });

  test("stored bytes count old versions, and freed space shows up at the next count", async () => {
    const { t, s, b, base } = await setup();
    const batch = `${base}/projects/app/envs/dev/secrets/batch`;
    await b.post(batch, { upsert: { BIG: "x".repeat(60_000) } });
    await b.post(batch, { upsert: { BIG: "y".repeat(60_000) } });
    const used = t.db.select().from(secrets).get()?.ciphertext.byteLength ?? 0;

    const later = Date.now() + 6 * 60_000;
    const room = LIMITS.storedBytesPerOrg - 2 * used;
    expect(() => reserveStorage(t.db, s.orgId, room + 1, later)).toThrow("50 MiB");
    reserveStorage(t.db, s.orgId, room, later);
    expect(() => reserveStorage(t.db, s.orgId, 1, later)).toThrow("50 MiB");
    reserveStorage(t.db, "another-org", room, later);
    reserveStorage(t.db, s.orgId, 1, later + 6 * 60_000);
  });
});

test("tokens and sessions of one user share a request limit; others have their own", async () => {
  const { t, s, b } = await setup({
    config: { signupMode: "open" },
    rateLimits: { account: [new TokenBucketLimiter(5, 60)] },
  });
  const them = await seedUser(t, "them@x.dev");
  const call = (token: string) => t.app.request("/v1/me", { headers: { authorization: `Bearer ${token}` } });
  // Creating the project in `setup` was the first of five.
  for (let i = 0; i < 2; i++) expect((await call(s.token)).status).toBe(200);
  for (let i = 0; i < 2; i++) expect((await b.get("/v1/me")).status).toBe(200);
  expect((await call(s.token)).status).toBe(429);
  expect((await b.get("/v1/me")).status).toBe(429);
  expect((await call(them.token)).status).toBe(200);
});

describe("bot check on sign-up", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test("no account without a passed check, and it fails closed", async () => {
    const mail = fakeMailer();
    const turnstile = { siteKey: "site", secret: "shh" };
    const t = makeTestApp({ mailer: mail.mailer, config: { signupMode: "open", turnstile } });
    let answer: () => Response = () => Response.json({ success: true });
    const asked: unknown[] = [];
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      asked.push(JSON.parse(String(init.body)));
      return answer();
    }) as unknown as typeof fetch;
    const signUp = (extra = {}) =>
      browser(t).post("/api/auth/sign-up/email", { email: "a@x.dev", password: TEST_PASSWORD, name: "a", ...extra });

    expect((await signUp()).body.code).toBe("bot_check_failed");
    expect(asked).toEqual([]);
    answer = () => Response.json({ success: false, "error-codes": ["timeout-or-duplicate"] });
    expect(await signUp({ botCheck: "used" })).toMatchObject({ status: 400, body: { code: "bot_check_failed" } });
    answer = () => Response.json({ success: false, "error-codes": ["invalid-input-secret"] });
    expect((await signUp({ botCheck: "x" })).body.code).toBe("bot_check_unavailable");
    answer = () => new Response("<html>", { status: 502 });
    expect((await signUp({ botCheck: "x" })).body.code).toBe("bot_check_unavailable");
    expect(t.db.select().from(users).all()).toHaveLength(0);
    expect(mail.codes).toHaveLength(0);

    answer = () => Response.json({ success: true });
    expect((await signUp({ botCheck: "good" })).status).toBe(200);
    expect(asked.at(-1)).toEqual({ secret: "shh", response: "good" });
    expect((await browser(t).get("/auth-config")).body.botCheck).toBe("site");
  });
});
