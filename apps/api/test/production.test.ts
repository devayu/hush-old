import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { restore, snapshot } from "../src/backup";
import { loadConfig } from "../src/config";
import { checkCanaries } from "../src/crypto/canary";
import { generateKeyLine, parseKeyring } from "../src/crypto/keyring";
import { createDb } from "../src/db/client";
import { kekCanary } from "../src/db/schema";
import { createProject } from "../src/services/projects";
import { upsertSecrets } from "../src/services/secrets";
import { makeTestApp, seedUser, signUp, testKeyring } from "./helpers";

const dirs: string[] = [];
function temp() {
  const dir = mkdtempSync(join(tmpdir(), "hush-test-"));
  dirs.push(dir);
  return join(dir, "vault.db");
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { force: true, recursive: true });
});

test("closed signup rejects even the first visitor", async () => {
  const t = makeTestApp({ config: { signupMode: "closed" } });
  const res = await signUp(t, "visitor@example.com");
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ code: "EMAIL_PASSWORD_SIGN_UP_DISABLED" });
});

test("production refuses to create or adopt an empty database", () => {
  const file = temp();
  expect(() => createDb(file, true)).toThrow();
  expect(existsSync(file)).toBe(false);
  writeFileSync(file, "");
  expect(() => createDb(file, true)).toThrow();
  const env = {
    NODE_ENV: "production",
    HUSH_UI_ORIGIN: "https://example.org",
    HUSH_DB_PATH: file,
    HUSH_MASTER_KEYS: generateKeyLine("k1"),
  };
  expect(() => loadConfig(env)).toThrow("master key file");
  expect(() => loadConfig({ ...env, HUSH_DB_PATH: "relative" })).toThrow("absolute");
});

test("an unrelated key cannot claim an existing database", async () => {
  const { db } = makeTestApp();
  const { app } = makeTestApp({ db, config: { masterKeys: testKeyring("other") } });
  expect((await app.request("/healthz")).status).toBe(503);
  expect(db.select().from(kekCanary).all()).toHaveLength(1);
});

test("encrypted snapshots recover live and historical secrets and refuse tampering, missing keys and overwrite", async () => {
  const k1 = generateKeyLine("k1"),
    k2 = generateKeyLine("k2");
  const file = temp();
  const t = makeTestApp({ db: createDb(file), config: { masterKeys: parseKeyring(k1) } });
  const u = await seedUser(t, "owner@example.com");
  const p = createProject(t.db, { orgId: u.orgId, createdBy: u.userId, slug: "demo", name: "Demo" });
  const ref = { orgId: u.orgId, projectId: p.projectId, environmentId: p.environments.dev as string };
  const actor = { type: "system" as const, id: null, name: "test" };
  const both = parseKeyring(`${k2}\n${k1}`);
  upsertSecrets(t.db, t.config.masterKeys, ref, { API_KEY: "before" }, actor);
  checkCanaries(t.db, both);
  upsertSecrets(t.db, both, ref, { API_KEY: "after" }, actor);
  expect(() => checkCanaries(t.db, parseKeyring(k2))).toThrow();
  const copy = snapshot(t.db, both);
  const out = temp();
  expect(() => restore(copy, parseKeyring(k2), out)).toThrow();
  expect(existsSync(out)).toBe(false);
  restore(copy, both, out);
  expect(() => restore(copy, both, out)).toThrow();
  const db = createDb(out, true);
  expect(db.$client.query("select count(*) from secret_versions").values()).toEqual([[1]]);
  db.$client.close();
  t.db.$client.close();
  expect(() => restore(copy.slice(1), both, temp())).toThrow();
});
