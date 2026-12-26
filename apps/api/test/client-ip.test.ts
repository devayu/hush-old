import { expect, test } from "bun:test";
import { loadConfig } from "../src/config";
import { auditLog } from "../src/db/schema";
import { parseRanges, RAILWAY_EDGE, resolveClientIp } from "../src/middleware/clientIp";
import { makeTestApp, seedUser } from "./helpers";

const resolve = (
  peer: string,
  headers: Record<string, string>,
  over: { trusted?: boolean; edge?: string | false } = {},
) =>
  resolveClientIp({
    peer,
    trusted: over.trusted ?? false,
    header: (n) => headers[n],
    edge: over.edge === false ? undefined : parseRanges(over.edge ?? RAILWAY_EDGE),
  });

test("edge header is used only for peers in 100.64.0.0/10, only when configured, only when it is an IP", () => {
  const h = { "x-real-ip": "203.0.113.7" };
  expect(resolve("100.64.0.3", h)).toBe("203.0.113.7");
  expect(resolve("::ffff:100.127.9.9", h)).toBe("203.0.113.7");
  expect(resolve("100.64.0.3", { "x-real-ip": "2001:db8::1" })).toBe("2001:db8::1");
  expect(resolve("100.63.0.3", h)).toBe("100.63.0.3");
  expect(resolve("100.128.0.3", h)).toBe("100.128.0.3");
  expect(resolve("198.51.100.4", h)).toBe("198.51.100.4");
  expect(resolve("100.64.0.3", h, { edge: false })).toBe("100.64.0.3");
  expect(resolve("100.64.0.3", { "x-real-ip": "<script>" })).toBe("100.64.0.3");
  expect(resolve("100.64.0.3", {})).toBe("100.64.0.3");
});

test("your own proxy's network replaces Railway's, and a mistyped one stops the start", () => {
  const h = { "x-real-ip": "203.0.113.7" };
  const edge = "10.0.1.0/24, fd8a:2e64:167a::/64";
  expect(resolve("10.0.1.9", h, { edge })).toBe("203.0.113.7");
  expect(resolve("::ffff:10.0.1.9", h, { edge })).toBe("203.0.113.7");
  expect(resolve("fd8a:2e64:167a::5", h, { edge })).toBe("203.0.113.7");
  expect(resolve("10.0.2.9", h, { edge })).toBe("10.0.2.9");
  expect(resolve("100.64.0.3", h, { edge })).toBe("100.64.0.3");
  for (const bad of ["10.0.1.0", "10.0.1.0/0", "10.0.1.0/33", "10.0.1.0/", "x/24", "10.0.1.0/24,"])
    expect(() =>
      loadConfig({
        HUSH_PROXY_RANGE: bad,
        HUSH_PROXY_SECRET: "x",
        BETTER_AUTH_SECRET: "x",
        HUSH_MASTER_KEYS: `k1:${Buffer.alloc(32, 1).toString("base64")}`,
      }),
    ).toThrow("HUSH_PROXY_RANGE");
});

test("the proxy secret still wins, and loopback still uses the rightmost X-Forwarded-For", () => {
  const h = { "x-real-ip": "203.0.113.7", "x-hush-client-ip": "192.0.2.1", "x-forwarded-for": "6.6.6.6, 192.0.2.9" };
  expect(resolve("100.64.0.3", h, { trusted: true })).toBe("192.0.2.1");
  expect(resolve("127.0.0.1", h)).toBe("192.0.2.9");
});

test("audit_log rows cannot be updated or deleted", async () => {
  const t = makeTestApp();
  const u = await seedUser(t, "me@x.dev");
  await t.app.request(`/v1/orgs/${u.orgSlug}/projects`, {
    method: "POST",
    headers: { authorization: `Bearer ${u.token}`, "content-type": "application/json" },
    body: JSON.stringify({ slug: "demo", name: "Demo" }),
  });
  const before = t.db.select().from(auditLog).all();
  expect(before.length).toBeGreaterThan(0);
  expect(() => t.db.$client.run("DELETE FROM audit_log")).toThrow("append-only");
  expect(() => t.db.$client.run("UPDATE audit_log SET actor_name = 'x'")).toThrow("append-only");
  expect(t.db.select().from(auditLog).all()).toEqual(before);
});
