import { mkdir, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "./support/fixtures.ts";
import { playwright } from "./support/playwright.ts";

/**
 * Takes the pictures on the landing page from the real dashboard: `bun run --cwd e2e shots`. Not part of a normal run.
 * Run it again when the project page or the Vercel page looks different.
 */
const OUT = process.env.HUSH_SHOTS;
const DAY = 86_400_000;
const all = ["DATABASE_URL", "REDIS_URL", "RESEND_API_KEY", "SESSION_SECRET", "STRIPE_SECRET_KEY"];
const SHOP = [...all, "STRIPE_WEBHOOK_SECRET", "SENTRY_DSN", "S3_BUCKET", "OPENAI_API_KEY"];
const without = (...gone: string[]) => SHOP.filter((k) => !gone.includes(k));
const DEMO: Record<string, Record<string, string[]>> = {
  shop: { dev: SHOP, staging: without("REDIS_URL"), prod: without("STRIPE_WEBHOOK_SECRET") },
  blog: { dev: all, staging: all, prod: all },
  mailer: { dev: all, staging: all, prod: all },
  docs: { dev: all, staging: all, prod: all },
};

/** The database of this run. Its folder is the newest: files run at the same time share one service. */
async function database() {
  const names = (await readdir(tmpdir())).filter((n) => n.startsWith("hush-e2e-"));
  const dirs = await Promise.all(
    names.map(async (n) => ({ path: join(tmpdir(), n), at: (await stat(join(tmpdir(), n))).birthtimeMs })),
  );
  const newest = dirs.sort((a, b) => b.at - a.at)[0];
  if (!newest) throw new Error("no database");
  return new DatabaseSync(join(newest.path, "hush.db"), { timeout: 5000 });
}

test.skipIf(!OUT)("landing page pictures", async ({ app, me, services: { hush } }) => {
  if (!OUT) return;
  const must = async (method: string, path: string, body: object) => {
    const res = await hush.call(me, method, path, body);
    if (res.status >= 300) throw new Error(`${path}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body as { token: string };
  };
  const org = `/v1/orgs/${me.org}`;
  const { token } = await must("POST", `${org}/tokens`, {
    name: "Sams-MacBook-Pro",
    scope: "write",
    password: me.password,
  });
  const write = async (project: string, env: string, keys: string[], n = 1) => {
    const upsert = Object.fromEntries(keys.map((k) => [k, `demo-${n}`]));
    const path = `${org}/projects/${project}/envs/${env}/secrets/batch`;
    const { status } = await hush.call(token, "POST", path, { upsert });
    if (status !== 200) throw new Error(`${path}: ${status}`);
  };
  for (const [slug, envs] of Object.entries(DEMO)) {
    await must("POST", `${org}/projects`, { slug, name: slug[0]?.toUpperCase() + slug.slice(1) });
    for (const [env, keys] of Object.entries(envs)) await write(slug, env, keys);
  }
  // Some values have been changed since.
  await write("shop", "dev", ["DATABASE_URL", "OPENAI_API_KEY"], 2);
  await write("shop", "dev", ["OPENAI_API_KEY"], 3);
  await write("shop", "prod", ["DATABASE_URL", "STRIPE_SECRET_KEY"], 2);

  // One value for several projects.
  for (const env of ["dev", "staging", "prod"]) await write("@shared", env, ["OPENAI_API_KEY", "RESEND_API_KEY"]);
  const link = async (project: string, keys: string[]) => {
    for (const env of ["dev", "staging", "prod"]) {
      const links = keys.map((key) => ({ key, shared: { key, env } }));
      await must("POST", `${org}/projects/${project}/envs/${env}/links`, { links, replace: true });
    }
  };
  await link("shop", ["OPENAI_API_KEY"]);
  await link("blog", ["RESEND_API_KEY"]);
  await link("mailer", ["OPENAI_API_KEY", "RESEND_API_KEY"]);

  await hush.vercel("vercel/state", { team: { id: "team_1", name: "Acme" } });
  for (const name of ["shop", "blog", "docs", "landing", "status-page"]) {
    await hush.vercel("vercel/project", { name, deployed: true });
  }
  await app.open(`/${me.org}/vercel`);
  const { page, context } = playwright();
  await page.getByRole("button", { name: "Connect Vercel" }).click();
  await page.getByLabel("Your password").fill(me.password);
  await page.getByRole("button", { name: "Continue to Vercel" }).click();
  await page.getByRole("heading", { name: /^Linked/ }).waitFor();
  for (const name of ["shop", "blog", "docs"]) {
    await page.getByRole("button", { name: `Link ${name} to ${name}` }).click();
    await page.getByRole("button", { name: "Review changes" }).click();
    await page.getByRole("button", { name: "Link and send" }).click();
    await page.getByText(`Linked ${name} to ${name}.`).waitFor();
  }

  // Three projects with two targets each. Until then hush would write over the times below.
  await page.waitForFunction(
    () => (document.querySelector("main")?.textContent ?? "").split("Up to date").length === 7,
  );

  await mkdir(OUT, { recursive: true });
  const sharpTab = async (theme: string, cookies: Awaited<ReturnType<typeof context.cookies>>) => {
    // A tab of its own, for twice the pixels and the real typeface.
    const sharp = await context.browser()?.newContext({ deviceScaleFactor: 2, reducedMotion: "reduce" });
    if (!sharp) throw new Error("the browser is not running");
    await sharp.addCookies(cookies);
    await sharp.addInitScript((t) => localStorage.setItem("theme", t), theme);
    return { sharp, tab: await sharp.newPage() };
  };
  const ready = async (tab: typeof page) => {
    await tab.waitForLoadState("networkidle");
    await tab.evaluate(() => document.fonts.ready);
  };

  // What the audit log is there for: machines that read, someone who sends a key, a value that changes.
  const people = await database();
  people.prepare("update users set email = 'sam@acme.dev' where email = ?").run(me.email);
  people.close();
  const machine = (name: string, project: string, env: string) =>
    must("POST", `${org}/tokens`, { name, scope: "read", project, env, password: me.password });
  const ci = await machine("github-actions", "shop", "prod");
  const read = (from: { token: string }, project: string, env: string) =>
    hush.call(from.token, "GET", `${org}/projects/${project}/envs/${env}/export`);
  await read({ token }, "docs", "prod");
  await read({ token }, "mailer", "prod");
  await read(ci, "shop", "prod");
  const { url } = (await must("POST", `${org}/projects/mailer/envs/prod/key-requests`, {
    keys: ["POSTMARK_TOKEN", "POSTMARK_WEBHOOK_SECRET"],
  })) as unknown as { url: string };
  for (const theme of ["light", "dark"]) {
    const { sharp, tab } = await sharpTab(theme, []);
    await tab.setViewportSize({ width: 860, height: 632 });
    await tab.goto(url);
    await tab.getByLabel("POSTMARK_TOKEN").fill("demo");
    await ready(tab);
    await tab.mouse.click(5, 300);
    await tab.screenshot({ path: join(OUT, `ask-${theme}.png`) });
    if (theme === "dark") {
      await tab.getByRole("button", { name: "Send 1 key" }).click();
      await tab.getByText("Key sent").waitFor();
    }
    await sharp.close();
  }
  await read({ token }, "shop", "dev");

  // Everything was made seconds ago. Spread it over the past weeks, as in a vault that is in use.
  const db = await database();
  const rows = db.prepare("select id, version from secrets order by key, environment_id").all();
  const age = db.prepare("update secrets set updated_at = ? where id = ?");
  rows.forEach((row, i) => {
    const days = row.version === 1 ? 6 + ((i * 7) % 23) : 1 + (i % 5);
    age.run(Date.now() - days * DAY, row.id as string);
  });
  // The shop keeps its times: it was just changed, so its site does not use the new values yet.
  const synced = db.prepare(
    "update vercel_targets set synced_at = ?1, changed_at = ?1, deployed_at = ?1 where project_id = (select id from projects where slug = ?2)",
  );
  synced.run(Date.now() - DAY, "blog");
  synced.run(Date.now() - 3 * DAY, "docs");
  db.prepare("update vercel_connections set created_at = ?").run(Date.now() - 19 * DAY);
  db.exec("drop trigger audit_log_no_update"); // This database is thrown away afterwards.
  db.prepare("update audit_log set actor_name = 'sam@acme.dev' where actor_type = 'user'").run();
  db.prepare("update audit_log set ip = '203.0.113.24' where actor_type != 'anonymous'").run();
  db.prepare("update audit_log set ip = '198.51.100.7' where actor_type = 'anonymous'").run();
  const events = db.prepare("select id from audit_log order by id desc").all();
  const moment = db.prepare("update audit_log set created_at = ? where id = ?");
  events.forEach((row, i) => {
    moment.run(Date.now() - (4 + i * 37 + (i % 4) * 11) * 60_000, row.id as string);
  });
  db.close();

  const cookies = await context.cookies();
  for (const theme of ["light", "dark"]) {
    const { sharp, tab } = await sharpTab(theme, cookies);
    for (const [name, path, width, height] of [
      ["grid", "/shop", 1040, 764],
      ["vercel", "/vercel", 1040, 764],
      ["audit", "/audit", 1040, 764],
    ] as const) {
      await tab.setViewportSize({ width, height });
      await tab.goto(new URL(`/${me.org}${path}`, page.url()).href);
      await tab.getByText(/^API · \d+ ms$/).waitFor();
      await ready(tab);
      await tab.screenshot({ path: join(OUT, `${name}-${theme}.png`) });
    }
    await tab.setViewportSize({ width: 1040, height: 764 });
    await tab.goto(new URL(`/${me.org}/shared`, page.url()).href);
    await tab.getByRole("button", { name: "OPENAI_API_KEY" }).click();
    await tab.getByRole("dialog").getByText("shop").first().waitFor();
    // The sheet slides in first.
    await tab.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
    await tab.screenshot({ path: join(OUT, `shared-${theme}.png`) });
    await sharp.close();
  }
});
