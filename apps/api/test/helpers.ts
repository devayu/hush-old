import { eq } from "drizzle-orm";
import { type AppDeps, createApp } from "../src/app";
import { createApiToken } from "../src/auth/api-token";
import { createAuth } from "../src/auth/better-auth";
import type { Config } from "../src/config";
import { generateKeyLine, type Keyring, parseKeyring } from "../src/crypto/keyring";
import { createDb, type Db } from "../src/db/client";
import { runMigrations } from "../src/db/migrate";
import { orgMembers, orgs } from "../src/db/schema";
import type { Logger } from "../src/log";

export const PROXY_SECRET = "test-proxy-secret";
export const UI_ORIGIN = "http://localhost:3000";
export const TEST_PASSWORD = "correct-horse-battery";

export function testKeyring(id = "k1"): Keyring {
  return parseKeyring(generateKeyLine(id));
}

export function testConfig(over: Partial<Config> = {}): Config {
  return {
    port: 0,
    dbPath: ":memory:",
    uiOrigin: UI_ORIGIN,
    signupMode: "first-user",
    masterKeys: testKeyring(),
    proxySecret: PROXY_SECRET,
    betterAuthSecret: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64"),
    logLevel: "error",
    version: "0.0.0-test",
    ...over,
  };
}

export function makeTestApp(
  opts: {
    db?: Db;
    config?: Partial<Config>;
    log?: Logger;
    openSecret?: AppDeps["openSecret"];
    rateLimits?: AppDeps["rateLimits"];
  } = {},
) {
  const config = testConfig(opts.config);
  const db = opts.db ?? createDb(":memory:");
  runMigrations(db);
  const auth = createAuth(db, config);
  const app = createApp({ db, auth, config, log: opts.log, openSecret: opts.openSecret, rateLimits: opts.rateLimits });
  return { app, db, auth, config };
}

type TestApp = ReturnType<typeof makeTestApp>;

/** A fresh private-range IP, so Better Auth's per-IP limiter (process-wide) never trips across tests. */
export function randomIp(): string {
  const b = crypto.getRandomValues(new Uint8Array(2));
  return `10.${b[0]}.${b[1]}.${1 + ((b[0] ?? 0) % 250)}`;
}

/** Headers the Next proxy sends to the API. */
export function proxyHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    "x-quickie-proxy-secret": PROXY_SECRET,
    origin: UI_ORIGIN,
    "content-type": "application/json",
    "x-quickie-client-ip": randomIp(),
    ...extra,
  };
}

export async function signUp(t: TestApp, email: string, password = TEST_PASSWORD): Promise<Response> {
  return t.app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: proxyHeaders(),
    body: JSON.stringify({ email, password, name: email.split("@")[0] }),
  });
}

/** Signs up `email`, returns the session cookie, personal org and a write token. */
export async function seedUser(t: TestApp, email: string) {
  const res = await signUp(t, email);
  if (res.status !== 200) throw new Error(`sign-up failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { user: { id: string } };
  const userId = body.user.id;
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const org = t.db
    .select({ id: orgs.id, slug: orgs.slug })
    .from(orgMembers)
    .innerJoin(orgs, eq(orgs.id, orgMembers.orgId))
    .where(eq(orgMembers.userId, userId))
    .get();
  if (!org) throw new Error("no personal org");
  const { token, id: tokenId } = createApiToken(t.db, { orgId: org.id, userId, name: "test", scope: "write" });
  return { userId, orgId: org.id, orgSlug: org.slug, cookie, token, tokenId };
}
