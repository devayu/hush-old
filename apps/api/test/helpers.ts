import { createSealOpener, SEAL_BATCH, SEAL_HEADER, sealContext, sealValue } from "@hush/shared";
import { eq } from "drizzle-orm";
import { type AppDeps, createApp } from "../src/app";
import { createApiToken } from "../src/auth/api-token";
import { createAuth } from "../src/auth/better-auth";
import type { Config } from "../src/config";
import { generateKeyLine, type Keyring, parseKeyring } from "../src/crypto/keyring";
import { masterKeys } from "../src/crypto/master";
import { createVault, type Vault } from "../src/crypto/vault";
import { createDb, type Db } from "../src/db/client";
import { runMigrations } from "../src/db/migrate";
import { orgMembers, orgs } from "../src/db/schema";
import { type Logger, silentLogger } from "../src/log";
import type { AlertKind, CodePurpose, Mailer, NoticeKind } from "../src/services/mailer";
import { createVercel } from "../src/vercel";

export const PROXY_SECRET = "test-proxy-secret";
export const UI_ORIGIN = "http://localhost:3000";
export const TEST_PASSWORD = "correct-horse-battery";

export function testKeyring(id = "k1"): Keyring {
  return parseKeyring(generateKeyLine(id));
}

function testConfig(over: Partial<Config> = {}): Config & { masterKeys: Keyring } {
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
  } as Config & { masterKeys: Keyring };
}

export function makeTestApp(
  opts: {
    db?: Db;
    config?: Partial<Config>;
    vault?: Vault;
    log?: Logger;
    openSecret?: AppDeps["openSecret"];
    rateLimits?: AppDeps["rateLimits"];
    mailer?: Mailer;
  } = {},
) {
  const config = testConfig(opts.config);
  const db = opts.db ?? createDb(":memory:");
  runMigrations(db);
  const auth = createAuth(db, config, opts.mailer);
  const vault = opts.vault ?? createVault(db, masterKeys(config), opts.log);
  const log = opts.log ?? silentLogger;
  const vercel = createVercel({ db, vault, config, log, alerts: auth.alerts });
  const app = createApp({
    db,
    auth,
    config,
    vault,
    log,
    vercel,
    openSecret: opts.openSecret,
    rateLimits: opts.rateLimits,
  });
  return { app, db, auth, config, vault, vercel };
}

export type TestApp = ReturnType<typeof makeTestApp>;

/** Records what would have been emailed. */
export function fakeMailer() {
  const codes: { to: string; purpose: CodePurpose; code: string }[] = [];
  const notices: { to: string; kind: NoticeKind }[] = [];
  const alerts: { to: string; kind: AlertKind; details: Record<string, unknown> }[] = [];
  const mailer: Mailer = {
    code: (to, purpose, code) => void codes.push({ to, purpose, code }),
    notice: (to, kind) => void notices.push({ to, kind }),
    alert: (to, kind, details) => void alerts.push({ to, kind, details }),
  };
  return { mailer, codes, notices, alerts, lastCode: () => codes.at(-1)?.code ?? "" };
}

/** A fresh private-range IP, so Better Auth's per-IP limiter (process-wide) never trips across tests. */
export function randomIp(): string {
  const b = crypto.getRandomValues(new Uint8Array(2));
  return `10.${b[0]}.${b[1]}.${1 + ((b[0] ?? 0) % 250)}`;
}

/** Headers the Next proxy sends to the API. */
export function proxyHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    "x-hush-proxy-secret": PROXY_SECRET,
    origin: UI_ORIGIN,
    "content-type": "application/json",
    "x-hush-client-ip": randomIp(),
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

export type Json = Record<string, unknown>;

/** What the dashboard sends: a new secret value goes into a box for the API, anything else as it is. */
export async function sessionBody(t: TestApp, cookie: string, method: string, path: string, body: Json) {
  const write = /^\/v1\/orgs\/([^/]+)\/projects\/([^/]+)\/envs\/([^/]+)\/secrets\/([^/]+)$/.exec(path);
  if (!write || !(method === "PUT" || path.endsWith("/batch"))) return JSON.stringify(body);
  const [, org = "", project = "", env = "", last = ""] = write;
  const res = await t.app.request("/v1/seal-key", { headers: proxyHeaders({ cookie }) });
  const { publicKey } = (await res.json()) as { publicKey: string };
  const at = sealContext({ org, project, env, key: method === "PUT" ? last : SEAL_BATCH });
  return JSON.stringify({ sealed: await sealValue(JSON.stringify(body), publicKey, at, "save") });
}

/** Browser stand-in: keeps cookies between calls, drops the ones the server expires. */
export function browser(t: TestApp, cookie = "") {
  const jar = new Map(
    cookie
      .split("; ")
      .filter(Boolean)
      .map((c) => [c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1)] as const),
  );
  async function call(method: string, path: string, body?: Json, extra: Record<string, string> = {}) {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await t.app.request(path, {
      method,
      headers: proxyHeaders({ cookie, ...extra }),
      body: body ? await sessionBody(t, cookie, method, path, body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair = "", ...attrs] = c.split("; ");
      const name = pair.slice(0, pair.indexOf("="));
      if (attrs.some((a) => a.toLowerCase() === "max-age=0")) jar.delete(name);
      else jar.set(name, pair.slice(pair.indexOf("=") + 1));
    }
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Json, headers: res.headers };
  }
  return {
    jar,
    get: (path: string) => call("GET", path),
    post: (path: string, body: Json = {}) => call("POST", path, body),
    put: (path: string, body: Json) => call("PUT", path, body),
    delete: (path: string) => call("DELETE", path),
    /** Opens a secret the way the dashboard does. */
    async reveal(path: string) {
      const box = await createSealOpener();
      const res = await call("GET", path, undefined, { [SEAL_HEADER]: box.publicKey });
      const [, org = "", project = "", env = "", key = ""] =
        /^\/v1\/orgs\/([^/]+)\/projects\/([^/]+)\/envs\/([^/]+)\/secrets\/([^/]+)$/.exec(path) ?? [];
      const sealed = res.body?.sealed;
      const value = typeof sealed === "string" ? await box.open(sealed, sealContext({ org, project, env, key })) : null;
      return { ...res, value };
    },
    signIn: (email: string, password = TEST_PASSWORD) => call("POST", "/api/auth/sign-in/email", { email, password }),
    signedIn: async () => (await call("GET", "/v1/me")).status === 200,
  };
}
