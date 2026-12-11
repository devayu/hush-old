import { describe, expect, test } from "bun:test";
import { createApiToken } from "../src/auth/api-token";
import { createLogger } from "../src/log";
import { createProject } from "../src/services/projects";
import { upsertSecrets } from "../src/services/secrets";
import { makeTestApp, PROXY_SECRET, proxyHeaders, seedUser } from "./helpers";

describe("logging & redaction (F6)", () => {
  test("captured logs during set, export/reveal, login and token create contain no plaintext secret, token, password or cookie", async () => {
    const lines: string[] = [];
    const log = createLogger("debug", (line) => lines.push(line));
    const t = makeTestApp({ log });

    const password = "ultra-secret-password-9911";
    const secretValue = "sk_live_SUPER_SECRET_VALUE_8822";

    // Sign up & login
    const s = await seedUser(t, "me@x.dev");
    const loginRes = await t.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: proxyHeaders(),
      body: JSON.stringify({ email: "me@x.dev", password }),
    });
    expect(loginRes.status).toBe(401);

    // Create project & set secret
    const proj = createProject(t.db, { orgId: s.orgId, slug: "demo", name: "Demo", createdBy: s.userId });
    const devId = proj.environments.dev as string;
    upsertSecrets(
      t.db,
      t.config.masterKeys,
      { orgId: s.orgId, projectId: proj.projectId, environmentId: devId },
      { API_KEY: secretValue },
      { type: "user", id: s.userId, name: "me@x.dev" },
    );

    // Create a second API token and use both cookie & token to export and call /v1/me
    const extraToken = createApiToken(t.db, { orgId: s.orgId, userId: s.userId, name: "ci", scope: "read" });

    const expSession = await t.app.request(`/v1/orgs/${s.orgSlug}/projects/demo/envs/dev/export`, {
      headers: proxyHeaders({ cookie: s.cookie }),
    });
    expect(expSession.status).toBe(200);
    expect(await expSession.json()).toEqual({ API_KEY: secretValue });

    const expToken = await t.app.request(`/v1/orgs/${s.orgSlug}/projects/demo/envs/dev/export`, {
      headers: { authorization: `Bearer ${extraToken.token}` },
    });
    expect(expToken.status).toBe(200);

    const meRes = await t.app.request("/v1/me", {
      headers: { authorization: `Bearer ${s.token}` },
    });
    expect(meRes.status).toBe(200);

    // Sanity check: we actually captured access logs.
    expect(lines.length).toBeGreaterThanOrEqual(4);

    const cookieVal = s.cookie.split("=").slice(1).join("=");
    const combined = lines.join("\n");
    expect(combined).not.toContain(secretValue);
    expect(combined).not.toContain(password);
    expect(combined).not.toContain(s.token);
    expect(combined).not.toContain(extraToken.token);
    expect(combined).not.toContain(cookieVal);
    expect(combined).not.toContain(PROXY_SECRET);
  });

  test("createLogger redacts sensitive field names at any depth, case-insensitively", () => {
    const lines: string[] = [];
    const log = createLogger("debug", (line) => lines.push(line));

    log.info("audit_test", {
      value: "plain-val",
      values: { A: "plain-a" },
      secrets: ["plain-sec"],
      token: "hush_secret_token",
      password: "my-password",
      Authorization: "Bearer hush_secret_auth",
      Cookie: "quickie.session_token=abc",
      "Set-Cookie": "quickie.session_token=def",
      "X-Quickie-Proxy-Secret": "my-proxy-secret",
      nested: {
        deep: [{ password: "nested-password", token: "nested-token", safe: "ok" }],
      },
    });

    expect(lines).toHaveLength(1);
    const raw = lines[0] as string;
    for (const forbidden of [
      "plain-val",
      "plain-a",
      "plain-sec",
      "hush_secret_token",
      "my-password",
      "hush_secret_auth",
      "quickie.session_token=abc",
      "quickie.session_token=def",
      "my-proxy-secret",
      "nested-password",
      "nested-token",
    ]) {
      expect(raw).not.toContain(forbidden);
    }

    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(parsed.value).toBe("[redacted]");
    expect(parsed.token).toBe("[redacted]");
    expect(parsed.password).toBe("[redacted]");
    expect(parsed.Authorization).toBe("[redacted]");
    expect(parsed.Cookie).toBe("[redacted]");
    expect(parsed["Set-Cookie"]).toBe("[redacted]");
    expect(parsed["X-Quickie-Proxy-Secret"]).toBe("[redacted]");
    expect((parsed.nested as { deep: Array<{ safe: string; password: string; token: string }> }).deep[0]).toEqual({
      password: "[redacted]",
      token: "[redacted]",
      safe: "ok",
    });
  });

  test("deeply nested objects beyond max depth are truncated rather than leaked unredacted", () => {
    const lines: string[] = [];
    const log = createLogger("debug", (line) => lines.push(line));
    let cur: Record<string, unknown> = { password: "deep-secret-password" };
    for (let i = 0; i < 15; i++) cur = { child: cur };
    log.info("deep_test", cur);
    expect(lines[0]).not.toContain("deep-secret-password");
    expect(lines[0]).toContain("[truncated]");
  });
});
