import { describe, expect, test } from "bun:test";
import { makeTestApp, PROXY_SECRET, proxyHeaders, seedUser, TEST_PASSWORD, UI_ORIGIN } from "./helpers";

const body = JSON.stringify({ email: "me@x.dev", password: TEST_PASSWORD });

describe("proxyGate on /api/auth/*", () => {
  test("no proxy secret -> 404 not_found", async () => {
    const { app } = makeTestApp();
    const res = await app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: UI_ORIGIN },
      body,
    });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("not_found");
  });

  test("wrong proxy secret -> 404; GET too", async () => {
    const { app } = makeTestApp();
    const res = await app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: proxyHeaders({ "x-quickie-proxy-secret": `${PROXY_SECRET}x` }),
      body,
    });
    expect(res.status).toBe(404);
    const get = await app.request("/api/auth/get-session");
    expect(get.status).toBe(404);
  });

  test("with the secret the request reaches Better Auth", async () => {
    const t = makeTestApp();
    await seedUser(t, "me@x.dev");
    const ok = await t.app.request("/api/auth/sign-in/email", { method: "POST", headers: proxyHeaders(), body });
    expect(ok.status).toBe(200);
    expect(ok.headers.getSetCookie().some((c) => c.startsWith("quickie.session_token="))).toBe(true);

    const bad = await t.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: proxyHeaders(),
      body: JSON.stringify({ email: "me@x.dev", password: "wrong-password-123" }),
    });
    expect(bad.status).toBe(401);
  });

  test("spoofed x-quickie-client-ip without the secret is ignored", async () => {
    const t = makeTestApp();
    const { token } = await seedUser(t, "me@x.dev");
    // a token request (no proxy secret) cannot choose the IP recorded for the token
    const res = await t.app.request("/v1/me", {
      headers: { authorization: `Bearer ${token}`, "x-quickie-client-ip": "6.6.6.6" },
    });
    expect(res.status).toBe(200);
    const row = t.db.$client.query("select last_used_ip as ip from api_tokens").get() as { ip: string | null };
    expect(row.ip).not.toBe("6.6.6.6");

    // a session cookie without the proxy secret is not a session
    const s = await seedUser(makeTestApp(), "other@x.dev");
    const noSecret = await t.app.request("/v1/me", { headers: { cookie: s.cookie } });
    expect(noSecret.status).toBe(401);
  });
});
