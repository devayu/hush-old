import { describe, expect, test } from "bun:test";
import { LIMITS, sealContext, sealValue } from "@hush/shared";
import { createSealKeys } from "../src/services/seal-keys";
import { browser, makeTestApp, proxyHeaders, seedUser, TEST_PASSWORD } from "./helpers";

describe("answers from the public API", () => {
  test("every kind of answer carries the security headers", async () => {
    const t = makeTestApp();
    const s = await seedUser(t, "me@x.dev");
    const auth = { authorization: `Bearer ${s.token}` };
    const answers = [
      await t.app.request("/healthz"),
      await t.app.request("/v1/me"),
      await t.app.request("/v1/me", { headers: auth }),
      await t.app.request("/nope"),
      await t.app.request("/api/auth/get-session"),
    ];
    expect(answers.map((r) => r.status)).toEqual([200, 401, 200, 404, 404]);
    for (const { headers } of answers) {
      expect(headers.get("strict-transport-security")).toContain("max-age=63072000");
      expect(headers.get("content-security-policy")).toContain("default-src 'none'");
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      expect(headers.get("x-frame-options")).toBe("DENY");
      expect(headers.get("cache-control")).toContain("no-store");
    }
  });
});

describe("guessing a password from many addresses", () => {
  test("stops per account, not for the owner's own browser, and says the same for unknown addresses", async () => {
    const t = makeTestApp();
    await seedUser(t, "me@x.dev");
    const owner = browser(t);
    expect((await owner.signIn("me@x.dev")).status).toBe(200);

    // `browser` uses a new address for every call, so only the per-account limit can stop this.
    const thief = browser(t);
    const tries = async (email: string) => {
      const seen: number[] = [];
      for (let i = 0; i < 12; i++) seen.push((await thief.signIn(email, `wrong-password-${i}`)).status);
      return seen;
    };
    const known = await tries("me@x.dev");
    expect(known.slice(0, 9).every((s) => s === 401)).toBe(true);
    expect(known.slice(-2)).toEqual([429, 429]);
    // Even the right password waits.
    expect((await thief.signIn("ME@x.dev", TEST_PASSWORD)).status).toBe(429);
    expect((await owner.signIn("me@x.dev")).status).toBe(200);

    const unknown = await tries("nobody@x.dev");
    expect(unknown.at(-1)).toBe(429);
  });
});

describe("saving a value from the dashboard", () => {
  async function setup() {
    const t = makeTestApp();
    const s = await seedUser(t, "me@x.dev");
    const b = browser(t, s.cookie);
    await b.post(`/v1/orgs/${s.orgSlug}/projects`, { slug: "app", name: "App" });
    const envs = `/v1/orgs/${s.orgSlug}/projects/app/envs`;
    /** Sends the body exactly as given, unlike `browser`. */
    const raw = async (method: string, path: string, body: object, headers = proxyHeaders({ cookie: s.cookie })) => {
      const res = await t.app.request(`${envs}/${path}`, { method, headers, body: JSON.stringify(body) });
      return { status: res.status, text: await res.text() };
    };
    const { publicKey } = (await b.get("/v1/seal-key")).body as { publicKey: string };
    const box = (body: object, env: string, key: string, use: "save" | "reveal" = "save") =>
      sealValue(JSON.stringify(body), publicKey, sealContext({ org: s.orgSlug, project: "app", env, key }), use);
    const token = { authorization: `Bearer ${s.token}`, "content-type": "application/json" };
    return { b, envs, raw, box, token };
  }

  test("goes in locked and comes back the same, one at a time or many", async () => {
    const { b, envs } = await setup();
    expect((await b.put(`${envs}/dev/secrets/ONE`, { value: "ü🔑\n" })).status).toBe(201);
    expect((await b.post(`${envs}/dev/secrets/batch`, { upsert: { TWO: "2" } })).status).toBe(200);
    expect((await b.post(`${envs}/dev/secrets/batch`, { upsert: { TWO: "3" }, createOnly: true })).status).toBe(409);
    await b.post("/v1/me/confirm-reveals", { password: TEST_PASSWORD });
    expect((await b.reveal(`${envs}/dev/secrets/ONE`)).value).toBe("ü🔑\n");
    expect((await b.reveal(`${envs}/dev/secrets/TWO`)).value).toBe("2");
  });

  test("is refused in plain text, and tokens still work as before", async () => {
    const { raw, token } = await setup();
    for (const [method, path, body] of [
      ["PUT", "dev/secrets/A", { value: "plain-value" }],
      ["POST", "dev/secrets/batch", { upsert: { A: "plain-value" } }],
    ] as const) {
      const refused = await raw(method, path, body);
      expect(refused.status).toBe(400);
      expect(refused.text).toContain("out of date");
      expect(refused.text).not.toContain("plain-value");
      expect((await raw(method, path, body, token)).status).toBeLessThan(300);
    }
  });

  test("a box cannot be moved to another secret, turned around or changed", async () => {
    const { b, raw, box, envs } = await setup();
    const sealed = await box({ value: "v" }, "dev", "A");
    const bad = [
      ["dev/secrets/B", sealed],
      ["prod/secrets/A", sealed],
      ["dev/secrets/A", await box({ value: "v" }, "dev", "A", "reveal")],
      ["dev/secrets/A", `${sealed.slice(0, -2)}AA`],
      ["dev/secrets/A", "junk"],
    ] as const;
    for (const [path, value] of bad) {
      const res = await raw("PUT", path, { sealed: value });
      expect(res.status).toBe(400);
      expect(res.text).toContain("Nothing was saved");
    }
    expect((await b.get(`${envs}/dev/secrets`)).body.secrets).toEqual([]);
    expect((await raw("PUT", "dev/secrets/A", { sealed })).status).toBe(201);
  });

  test("the size and shape rules still hold inside the box", async () => {
    const { raw, box } = await setup();
    const put = async (body: object) => raw("PUT", "dev/secrets/A", { sealed: await box(body, "dev", "A") });
    expect((await put({ value: "x".repeat(LIMITS.valueMaxBytes + 1) })).text).toContain("larger than 64 KiB");
    expect((await put({ nope: 1 })).status).toBe(400);
    // Just under 1 MiB of text goes through sealed, just over does not.
    const batch = async (count: number, size: number) => {
      const upsert = Object.fromEntries(Array.from({ length: count }, (_, i) => [`K${i}`, "x".repeat(size)]));
      return raw("POST", "dev/secrets/batch", { sealed: await box({ upsert }, "dev", "*") });
    };
    expect((await batch(16, 65_400)).status).toBe(200);
    expect((await batch(17, 65_400)).text).toContain("larger than 1 MiB");
  });

  test("the key changes every hour and an old one opens nothing two hours later", async () => {
    let at = 0;
    const keys = createSealKeys(() => at);
    const first = await keys.publicKey();
    const sealed = await sealValue("v", first, "x", "save");
    at += 59 * 60_000;
    expect(await keys.publicKey()).toBe(first);
    at += 2 * 60_000;
    expect(await keys.publicKey()).not.toBe(first);
    expect(await keys.open(sealed, "x")).toBe("v");
    at += 60 * 60_000;
    expect(keys.open(sealed, "x")).rejects.toThrow();
    // Nobody asked for hours: both old keys go at once.
    const later = await sealValue("v", await keys.publicKey(), "x", "save");
    at += 5 * 60 * 60_000;
    expect(keys.open(later, "x")).rejects.toThrow();
  });
});
