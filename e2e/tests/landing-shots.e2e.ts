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
  const { token } = await must("POST", `${org}/tokens`, { name: "demo", scope: "write", password: me.password });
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
  db.close();

  await mkdir(OUT, { recursive: true });
  const cookies = await context.cookies();
  for (const theme of ["light", "dark"]) {
    // A tab of its own, for twice the pixels and the real typeface.
    const sharp = await context.browser()?.newContext({
      viewport: { width: 1400, height: 760 },
      deviceScaleFactor: 2,
      reducedMotion: "reduce",
    });
    if (!sharp) throw new Error("the browser is not running");
    await sharp.addCookies(cookies);
    await sharp.addInitScript((t) => localStorage.setItem("theme", t), theme);
    const tab = await sharp.newPage();
    for (const [name, path, width, height] of [
      ["grid", "/shop", 1400, 760],
      ["vercel", "/vercel", 1100, 760],
    ] as const) {
      await tab.setViewportSize({ width, height });
      await tab.goto(new URL(`/${me.org}${path}`, page.url()).href);
      await tab.getByText(/^API · \d+ ms$/).waitFor();
      await tab.waitForLoadState("networkidle");
      await tab.evaluate(() => document.fonts.ready);
      await tab.screenshot({ path: join(OUT, `${name}-${theme}.png`) });
    }
    await sharp.close();
  }
});
