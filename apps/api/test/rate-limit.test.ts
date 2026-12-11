import { describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { auditLog } from "../src/db/schema";
import { TokenBucketLimiter } from "../src/middleware/rateLimit";
import { makeTestApp, proxyHeaders, randomIp, seedUser, TEST_PASSWORD } from "./helpers";

describe("rate limits (C7)", () => {
  test("6th sign-in in 60 s from one IP -> 429 with Retry-After, X-Retry-After and rate_limited body", async () => {
    const t = makeTestApp();
    await seedUser(t, "me@x.dev");
    const ipA = randomIp();
    const ipB = randomIp();

    for (let i = 1; i <= 5; i++) {
      const res = await t.app.request("/api/auth/sign-in/email", {
        method: "POST",
        headers: proxyHeaders({ "x-quickie-client-ip": ipA }),
        body: JSON.stringify({ email: "me@x.dev", password: "wrong-password-123" }),
      });
      expect(res.status).toBe(401);
    }

    const sixth = await t.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: proxyHeaders({ "x-quickie-client-ip": ipA }),
      body: JSON.stringify({ email: "me@x.dev", password: TEST_PASSWORD }),
    });
    expect(sixth.status).toBe(429);
    expect(sixth.headers.get("cache-control")).toBe("no-store");
    const retryAfter = Number(sixth.headers.get("retry-after"));
    const xRetryAfter = Number(sixth.headers.get("x-retry-after"));
    expect(retryAfter).toBeGreaterThan(0);
    expect(xRetryAfter).toBe(retryAfter);
    const body = (await sixth.json()) as {
      error: { code: string; message: string; requestId: string; retryAfterSeconds: number };
    };
    expect(body.error.code).toBe("rate_limited");
    expect(body.error.requestId).toBeTruthy();
    expect(body.error.retryAfterSeconds).toBe(retryAfter);

    // A different trusted IP is not affected.
    const otherIp = await t.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: proxyHeaders({ "x-quickie-client-ip": ipB }),
      body: JSON.stringify({ email: "me@x.dev", password: TEST_PASSWORD }),
    });
    expect(otherIp.status).toBe(200);
  });

  test("31st failed token auth in 60 s from one IP -> 429; other IPs unaffected", async () => {
    const t = makeTestApp();
    const ipA = randomIp();
    const ipB = randomIp();
    const badBearer = `Bearer hush_${"A".repeat(43)}`;

    for (let i = 1; i <= 30; i++) {
      const res = await t.app.request("/v1/me", {
        headers: proxyHeaders({ "x-quickie-client-ip": ipA, authorization: badBearer }),
      });
      expect(res.status).toBe(401);
    }

    const res31 = await t.app.request("/v1/me", {
      headers: proxyHeaders({ "x-quickie-client-ip": ipA, authorization: badBearer }),
    });
    expect(res31.status).toBe(429);
    const retryAfter = Number(res31.headers.get("retry-after"));
    const xRetryAfter = Number(res31.headers.get("x-retry-after"));
    expect(retryAfter).toBeGreaterThan(0);
    expect(xRetryAfter).toBe(retryAfter);
    const body = (await res31.json()) as {
      error: { code: string; message: string; requestId: string; retryAfterSeconds: number };
    };
    expect(body.error.code).toBe("rate_limited");
    expect(body.error.requestId).toBeTruthy();
    expect(body.error.retryAfterSeconds).toBe(retryAfter);

    // Different trusted IP still gets 401 (not 429).
    const other = await t.app.request("/v1/me", {
      headers: proxyHeaders({ "x-quickie-client-ip": ipB, authorization: badBearer }),
    });
    expect(other.status).toBe(401);
  });

  test("valid token from an IP whose failed-token bucket is empty -> 200; next bad token -> 429", async () => {
    const t = makeTestApp();
    const s = await seedUser(t, "valid@x.dev");
    const ip = randomIp();
    const badBearer = `Bearer hush_${"C".repeat(43)}`;

    for (let i = 1; i <= 30; i++) {
      const res = await t.app.request("/v1/me", {
        headers: proxyHeaders({ "x-quickie-client-ip": ip, authorization: badBearer }),
      });
      expect(res.status).toBe(401);
    }

    // The bucket is empty, but a valid token is verified first and never touches it.
    const valid = await t.app.request("/v1/me", {
      headers: proxyHeaders({ "x-quickie-client-ip": ip, authorization: `Bearer ${s.token}` }),
    });
    expect(valid.status).toBe(200);

    const blocked = await t.app.request("/v1/me", {
      headers: proxyHeaders({ "x-quickie-client-ip": ip, authorization: badBearer }),
    });
    expect(blocked.status).toBe(429);
    const retryAfter = Number(blocked.headers.get("retry-after"));
    expect(retryAfter).toBeGreaterThan(0);
    expect(Number(blocked.headers.get("x-retry-after"))).toBe(retryAfter);
    expect(((await blocked.json()) as { error: { code: string } }).error.code).toBe("rate_limited");

    // Failed attempts still write at most one throttled token.auth_failed row per IP per minute.
    const rows = t.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "token.auth_failed"), eq(auditLog.ip, ip)))
      .all();
    expect(rows).toHaveLength(1);
  });

  test("spoofed x-quickie-client-ip without proxy secret cannot bypass failed-token limit", async () => {
    const t = makeTestApp();
    const badBearer = `Bearer hush_${"B".repeat(43)}`;

    // Rotate x-quickie-client-ip on every request WITHOUT the proxy secret: all share the same untrusted bucket.
    for (let i = 1; i <= 30; i++) {
      const res = await t.app.request("/v1/me", {
        headers: {
          authorization: badBearer,
          "x-quickie-client-ip": `198.51.100.${i}`,
        },
      });
      expect(res.status).toBe(401);
    }

    const res31 = await t.app.request("/v1/me", {
      headers: {
        authorization: badBearer,
        "x-quickie-client-ip": "198.51.100.99",
      },
    });
    expect(res31.status).toBe(429);
  });

  test("authenticated principal rate limit returns 429 with headers and body", async () => {
    let now = 1_000_000;
    const principalLimiter = new TokenBucketLimiter(3, 60, () => now);
    const t = makeTestApp({ rateLimits: { principal: principalLimiter } });
    const s = await seedUser(t, "me@x.dev");

    for (let i = 0; i < 3; i++) {
      const r = await t.app.request("/v1/me", { headers: { authorization: `Bearer ${s.token}` } });
      expect(r.status).toBe(200);
    }

    const blocked = await t.app.request("/v1/me", { headers: { authorization: `Bearer ${s.token}` } });
    expect(blocked.status).toBe(429);
    const retryAfter = Number(blocked.headers.get("retry-after"));
    expect(retryAfter).toBeGreaterThan(0);
    expect(Number(blocked.headers.get("x-retry-after"))).toBe(retryAfter);
    const body = (await blocked.json()) as { error: { code: string; retryAfterSeconds: number; requestId: string } };
    expect(body.error.code).toBe("rate_limited");
    expect(body.error.retryAfterSeconds).toBe(retryAfter);

    // Session principal for the same user has its own key (`user:` vs `token:`) and is unaffected.
    const viaSession = await t.app.request("/v1/me", { headers: proxyHeaders({ cookie: s.cookie }) });
    expect(viaSession.status).toBe(200);

    // Advancing the clock refills tokens.
    now += 25_000;
    const afterRefill = await t.app.request("/v1/me", { headers: { authorization: `Bearer ${s.token}` } });
    expect(afterRefill.status).toBe(200);
  });
});
