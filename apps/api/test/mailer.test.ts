import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { loadConfig } from "../src/config";
import { generateKeyLine } from "../src/crypto/keyring";
import { createDb } from "../src/db/client";
import { MIGRATIONS_DIR, runMigrations } from "../src/db/migrate";
import { createLogger } from "../src/log";
import { createMailer } from "../src/services/mailer";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function resend(statuses: number[]) {
  type Body = Record<string, unknown> & { template?: { variables: Record<string, string> } };
  const calls: { key: string | null; body: Body }[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    calls.push({ key: new Headers(init.headers).get("idempotency-key"), body: JSON.parse(String(init.body)) });
    const status = statuses[calls.length - 1] ?? 200;
    if (status === 200) return Response.json({ id: "email-1" });
    return Response.json({ name: "some_error", message: "no", statusCode: status }, { status });
  }) as unknown as typeof fetch;
  return calls;
}

function mailer() {
  const lines: string[] = [];
  const m = createMailer(
    { email: { apiKey: "re_test", from: "hush <login@example.com>" } },
    createLogger("info", (l) => lines.push(l)),
    { retryDelaysMs: [1, 1] },
  );
  if (!m) throw new Error("mailer expected");
  const settled = async () => {
    for (let i = 0; i < 200 && lines.length === 0; i++) await Bun.sleep(2);
    return JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
  };
  return { m, lines, settled };
}

test("sends the template with its variables, and logs neither address nor code", async () => {
  const calls = resend([200]);
  const { m, lines, settled } = mailer();
  m.code("me@x.dev", "verify", "123456");
  expect(await settled()).toMatchObject({ msg: "email_sent", template: "hush-code", emailId: "email-1" });
  expect(calls[0]?.body).toMatchObject({
    to: "me@x.dev",
    subject: "Confirm your email · hush",
    template: { id: "hush-code", variables: { CODE: "123456", MINUTES: "10" } },
  });
  expect(lines.join()).not.toMatch(/123456|me@x\.dev/);
});

test("retries server errors with one idempotency key, and gives up on a rejected request", async () => {
  const flaky = resend([500, 429, 200]);
  const first = mailer();
  first.m.notice("me@x.dev", "password_changed");
  expect((await first.settled()).msg).toBe("email_sent");
  expect(flaky).toHaveLength(3);
  expect(new Set(flaky.map((c) => c.key)).size).toBe(1);

  const rejected = resend([422]);
  const second = mailer();
  second.m.notice("me@x.dev", "password_changed");
  expect(await second.settled()).toMatchObject({ msg: "email_failed", err: "some_error", attempts: 1 });
  expect(rejected).toHaveLength(1);
});

test("alerts say what happened and never pass on markup or links from a token name", async () => {
  const calls = resend([200]);
  const { m, settled } = mailer();
  m.alert("me@x.dev", "token_new_network", {
    token: { name: '<a href="https://evil.example">ci</a> naïve_1', prefix: "hush_ab12cd" },
    ip: "203.0.113.9",
    at: new Date("2026-12-03T08:12:30Z"),
  });
  await settled();
  const { TITLE, BODY } = calls[0]?.body.template?.variables ?? {};
  expect(TITLE).toBe("API token used from a new network");
  expect(BODY).toStartWith(
    'The API token "a href https evil example ci a naïve_1" (hush_ab12cd) was used from 203.0.113.9 on 3 Dec 2026, 08:12 UTC.',
  );
  expect(BODY).not.toMatch(/[<>]|evil\.example/);
});

test("config: open sign-up in production needs email, GitHub needs email, halves are refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "hush-config-"));
  try {
    const keyFile = join(dir, "keys");
    writeFileSync(keyFile, generateKeyLine("k1"));
    const base = {
      NODE_ENV: "production",
      HUSH_UI_ORIGIN: "https://example.org",
      HUSH_DB_PATH: join(dir, "x.db"),
      HUSH_MASTER_KEYS_FILE: keyFile,
      HUSH_PROXY_SECRET: "p",
      BETTER_AUTH_SECRET: "b",
    };
    const bots = { TURNSTILE_SITE_KEY: "s", TURNSTILE_SECRET_KEY: "k" };
    const email = { RESEND_API_KEY: "re_x", HUSH_EMAIL_FROM: "hush <a@example.org>" };
    expect(loadConfig(base)).toMatchObject({ signupMode: "closed", email: undefined, github: undefined });
    expect(() => loadConfig({ ...base, HUSH_SIGNUP: "open" })).toThrow("bot check configured");
    expect(() => loadConfig({ ...base, ...email, HUSH_SIGNUP: "open" })).toThrow("bot check configured");
    expect(() => loadConfig({ ...base, ...email, HUSH_SIGNUP: "first-user" })).toThrow("closed signup");
    expect(loadConfig({ ...base, ...email, ...bots, HUSH_SIGNUP: "open" }).signupMode).toBe("open");
    expect(() => loadConfig({ ...base, RESEND_API_KEY: "re_x" })).toThrow("HUSH_EMAIL_FROM");
    expect(() => loadConfig({ ...base, GITHUB_CLIENT_ID: "a", GITHUB_CLIENT_SECRET: "b" })).toThrow("needs email");
    expect(() => loadConfig({ ...base, ...email, GITHUB_CLIENT_ID: "a" })).toThrow("GITHUB_CLIENT_SECRET");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("upgrading marks accounts that already exist as verified, so nobody is locked out", () => {
  const dir = mkdtempSync(join(tmpdir(), "hush-migrate-"));
  try {
    const journal = JSON.parse(readFileSync(join(MIGRATIONS_DIR, "meta/_journal.json"), "utf8"));
    const old = journal.entries.slice(0, 2) as { tag: string }[];
    Bun.spawnSync(["mkdir", "-p", join(dir, "meta")]);
    writeFileSync(join(dir, "meta/_journal.json"), JSON.stringify({ ...journal, entries: old }));
    for (const e of old) {
      writeFileSync(join(dir, `${e.tag}.sql`), readFileSync(join(MIGRATIONS_DIR, `${e.tag}.sql`)));
    }
    const db = createDb(":memory:");
    migrate(db, { migrationsFolder: dir });
    db.$client.run(
      "insert into users (id, name, email, email_verified, created_at, updated_at) values ('u', 'n', 'me@x.dev', 0, 1, 1)",
    );
    runMigrations(db);
    expect(db.$client.query("select email_verified, two_factor_enabled from users").values()).toEqual([[1, 0]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
