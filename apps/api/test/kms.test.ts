import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { restore, snapshot } from "../src/backup";
import { loadConfig } from "../src/config";
import { generateKeyLine } from "../src/crypto/keyring";
import { KeyServiceError, kmsMaster } from "../src/crypto/kms";
import { masterKeys } from "../src/crypto/master";
import { generateRecoveryKey, openWithRecovery, sealForRecovery } from "../src/crypto/recovery";
import { createVault, recoverKeys } from "../src/crypto/vault";
import { createDb } from "../src/db/client";
import { environmentKeys, environments, kekCanary, secrets, secretVersions } from "../src/db/schema";
import { createProject } from "../src/services/projects";
import { upsertSecrets } from "../src/services/secrets";
import { fakeKms, KMS_CREDENTIALS, KMS_KEY } from "./fake-kms";
import { makeTestApp, seedUser, type TestApp, testKeyring } from "./helpers";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanup.splice(0)) fn();
});
function kms() {
  const k = fakeKms();
  cleanup.push(k.stop);
  return k;
}
function tempFile() {
  const dir = mkdtempSync(join(tmpdir(), "hush-kms-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "copy.db");
}
const bytes = (s: string) => new TextEncoder().encode(s);

async function setup(t: TestApp) {
  const u = await seedUser(t, "me@x.dev");
  const p = createProject(t.db, { orgId: u.orgId, slug: "app", name: "App", createdBy: u.userId });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await t.app.request(`/v1/orgs/${u.orgSlug}/projects/app/envs/${path}`, {
      method,
      headers: { authorization: `Bearer ${u.token}`, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> };
  };
  const ref = (env: string) => ({
    orgId: u.orgId,
    projectId: p.projectId,
    environmentId: p.environments[env as "dev"] as string,
  });
  return { u, call, ref };
}

describe("Google Cloud KMS", () => {
  test("every way of saving and opening works, with one key per environment and one call to open a whole one", async () => {
    const k = kms();
    const t = makeTestApp({ config: { masterKeys: undefined, kms: k.config } });
    const { call } = await setup(t);
    expect((await call("PUT", "dev/secrets/A", { value: "one" })).status).toBe(201);
    expect((await call("PUT", "dev/secrets/A", { value: "two" })).status).toBe(200);
    const upsert = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`K${i}`, `v${i}`]));
    expect((await call("POST", "dev/secrets/batch", { upsert, delete: [] })).status).toBe(200);
    expect((await call("POST", "dev/secrets/A/restore", { version: 1 })).status).toBe(200);
    expect(
      (await call("POST", "prod/secrets/copy", { fromProject: "app", fromEnv: "dev", overwrite: true })).status,
    ).toBe(200);
    expect((await call("GET", "dev/secrets/A")).body).toMatchObject({ value: "one", version: 3 });

    k.calls.length = 0;
    expect((await call("GET", "prod/export")).body).toEqual({ ...upsert, A: "one" });
    expect(k.calls.map((c) => c.verb)).toEqual(["decrypt"]);

    const rows = t.db.select().from(environmentKeys).all();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.masterKeyId === KMS_KEY)).toBe(true);
    const used = new Set(
      t.db
        .select()
        .from(secrets)
        .all()
        .map((s) => s.kekId),
    );
    expect(used).toEqual(new Set(rows.map((r) => r.id)));
  });

  test("two first writes at once end up with one key", async () => {
    const k = kms();
    const t = makeTestApp({ config: { masterKeys: undefined, kms: k.config } });
    const { call } = await setup(t);
    const saved = await Promise.all(["A", "B", "C"].map((key) => call("PUT", `dev/secrets/${key}`, { value: key })));
    expect(saved.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(t.db.select().from(environmentKeys).all()).toHaveLength(1);
    expect((await call("GET", "dev/export")).body).toEqual({ A: "A", B: "B", C: "C" });
  });

  test("an environment key moved to another environment does not open", async () => {
    const k = kms();
    const t = makeTestApp({ config: { masterKeys: undefined, kms: k.config } });
    const { call, ref } = await setup(t);
    await call("PUT", "dev/secrets/A", { value: "one" });
    t.db
      .update(environmentKeys)
      .set({ environmentId: ref("prod").environmentId })
      .run();
    t.db
      .update(secrets)
      .set({ environmentId: ref("prod").environmentId })
      .run();
    expect((await call("GET", "prod/secrets/A")).status).toBe(500);
  });

  test("deleting an environment deletes its key", async () => {
    const k = kms();
    const t = makeTestApp({ config: { masterKeys: undefined, kms: k.config } });
    const { call, ref } = await setup(t);
    await call("PUT", "dev/secrets/A", { value: "one" });
    t.db
      .delete(environments)
      .where(eq(environments.id, ref("dev").environmentId))
      .run();
    expect(t.db.select().from(environmentKeys).all()).toHaveLength(0);
  });

  test("short trouble is retried; access that is switched off gives 503 and nothing else breaks", async () => {
    const k = kms();
    const t = makeTestApp({ config: { masterKeys: undefined, kms: k.config } });
    const { call } = await setup(t);
    await call("PUT", "dev/secrets/A", { value: "one" });
    k.fail(503, "UNAVAILABLE", 2);
    expect((await call("GET", "dev/secrets/A")).body).toMatchObject({ value: "one" });

    // What Google answers when the key version is disabled, then when the account loses its role.
    for (const [status, code] of [
      [400, "FAILED_PRECONDITION"],
      [403, "PERMISSION_DENIED"],
    ] as const) {
      k.fail(status, code);
      const res = await call("GET", "dev/secrets/A");
      expect(res.status).toBe(503);
      expect(res.body.error).toMatchObject({ code: "kek_unavailable" });
      expect((await call("PUT", "dev/secrets/B", { value: "x" })).status).toBe(503);
      expect((await call("GET", "dev/secrets")).status).toBe(200);
    }
    k.work();
    expect((await call("GET", "dev/secrets/A")).status).toBe(200);
  });

  test("health asks Google at most once a minute", async () => {
    const k = kms();
    const { app, vault } = makeTestApp({ config: { masterKeys: undefined, kms: k.config } });
    await vault.check();
    const before = k.calls.length;
    for (let i = 0; i < 5; i++) expect((await app.request("/healthz")).status).toBe(200);
    expect(k.calls.length).toBe(before);
  });

  test("Google being down at start does not lock hush, the wrong key does", async () => {
    const k = kms();
    k.fail(403, "PERMISSION_DENIED");
    const down = makeTestApp({ config: { masterKeys: undefined, kms: k.config } });
    expect((await down.app.request("/healthz")).status).toBe(503);
    expect((await down.app.request("/v1/me")).status).toBe(401);

    const first = kms();
    const db = createDb(":memory:");
    await makeTestApp({ db, config: { masterKeys: undefined, kms: first.config } }).vault.check();
    const other = makeTestApp({ db, config: { masterKeys: undefined, kms: kms().config } });
    expect((await other.app.request("/v1/me")).status).toBe(503);
  });

  test("errors never quote the credentials", async () => {
    const k = kms();
    k.fail(403, "PERMISSION_DENIED");
    const e = await kmsMaster(k.config)
      .wrap(bytes("x"), bytes("y"))
      .catch((err: unknown) => err);
    expect(e).toBeInstanceOf(KeyServiceError);
    expect(JSON.stringify(e) + String(e)).not.toContain("PRIVATE KEY");
  });
});

describe("moving to KMS", () => {
  test("values locked by a local master key move over, keep opening, and no longer need it", async () => {
    const k = kms();
    const local = testKeyring("k1");
    const recovery = generateRecoveryKey();
    const old = makeTestApp({ config: { masterKeys: local } });
    const { u, ref } = await setup(old);
    const actor = { type: "user" as const, id: u.userId, name: "me" };
    for (const v of ["1", "2"]) upsertSecrets(old.db, local, ref("dev"), { A: v, B: v }, actor);
    upsertSecrets(old.db, local, ref("prod"), { A: "prod" }, actor);
    const before = old.db.select().from(secrets).all();

    const config = { kms: k.config, recoveryKey: recovery.publicKey };
    const both = createVault(old.db, masterKeys({ ...config, masterKeys: local }));
    expect(await both.upkeep()).toEqual({ relocked: 0, moved: 5, failed: 0 });
    expect(await both.upkeep()).toEqual({ relocked: 0, moved: 0, failed: 0 });
    // Only the locks changed, not the encrypted values.
    expect(
      old.db
        .select()
        .from(secrets)
        .all()
        .map((s) => Buffer.from(s.ciphertext).toString("hex")),
    ).toEqual(before.map((s) => Buffer.from(s.ciphertext).toString("hex")));
    for (const table of [secrets, secretVersions])
      expect(
        old.db
          .select()
          .from(table)
          .all()
          .some((s) => s.kekId === "k1"),
      ).toBe(false);

    const after = createVault(old.db, masterKeys(config));
    expect(await after.check()).toBe(true);
    const t = makeTestApp({ db: old.db, vault: after, config: { ...config, masterKeys: undefined } });
    const get = async (path: string, method = "GET", body?: unknown) =>
      (await (
        await t.app.request(`/v1/orgs/${u.orgSlug}/projects/app/envs/${path}`, {
          method,
          headers: { authorization: `Bearer ${u.token}`, "content-type": "application/json" },
          body: body ? JSON.stringify(body) : undefined,
        })
      ).json()) as Record<string, unknown>;
    expect(await get("dev/export")).toEqual({ A: "2", B: "2" });
    expect(await get("prod/export")).toEqual({ A: "prod" });
    await get("dev/secrets/A/restore", "POST", { version: 1 });
    expect(await get("dev/secrets/A")).toMatchObject({ value: "1" });
  });

  test("dropping the local key too early locks hush instead of losing track", async () => {
    const k = kms();
    const local = testKeyring("k1");
    const t = makeTestApp({ config: { masterKeys: local } });
    const { u, ref } = await setup(t);
    upsertSecrets(t.db, local, ref("dev"), { A: "1" }, { type: "user", id: u.userId, name: "me" });
    const tooEarly = createVault(t.db, masterKeys({ kms: k.config }));
    expect(await tooEarly.isLocked()).toBe(true);
    expect(await tooEarly.upkeep()).toEqual({ relocked: 0, moved: 0, failed: 0 });
  });

  test("going back to a local master key works too", async () => {
    const k = kms();
    const t = makeTestApp({ config: { masterKeys: undefined, kms: k.config } });
    const { call, ref } = await setup(t);
    await call("PUT", "dev/secrets/A", { value: "one" });
    const local = masterKeys({ masterKeys: testKeyring("k9") });
    const both = { ...local, byId: new Map([...local.byId, ...t.vault.keys.byId]) };
    expect(await createVault(t.db, both).upkeep()).toMatchObject({ relocked: 1, failed: 0 });
    const back = makeTestApp({ db: t.db, vault: createVault(t.db, local) });
    expect(await back.vault.isLocked()).toBe(false);
    expect(await back.vault.read(ref("dev"), (kr) => kr.keys.size)).toBe(2);
  });
});

describe("offline recovery key", () => {
  test("only the private half opens, and only with the same context", () => {
    const a = generateRecoveryKey();
    const sealed = sealForRecovery(a.publicKey, bytes("key"), bytes("ctx"));
    expect(new TextDecoder().decode(openWithRecovery(a.privateKey, sealed, bytes("ctx")))).toBe("key");
    expect(() => openWithRecovery(a.privateKey, sealed, bytes("other"))).toThrow("decryption failed");
    expect(() => openWithRecovery(generateRecoveryKey().privateKey, sealed, bytes("ctx"))).toThrow("decryption failed");
    expect(() => openWithRecovery(a.publicKey, sealed, bytes("ctx"))).toThrow("not a recovery key");
    expect(() => sealForRecovery(a.privateKey, bytes("key"), bytes("ctx"))).toThrow("not a recovery key");
  });

  test("with Google gone for good, a backup and the private key bring every value back", async () => {
    const k = kms();
    const recovery = generateRecoveryKey();
    const t = makeTestApp({ config: { masterKeys: undefined, kms: k.config, recoveryKey: recovery.publicKey } });
    const { u, call } = await setup(t);
    await call("PUT", "dev/secrets/A", { value: "old" });
    await call("PUT", "dev/secrets/A", { value: "new" });
    const backup = await snapshot(t.db, t.vault.keys);
    const file = tempFile();
    await restore(backup, t.vault.keys, tempFile());
    k.stop();

    const fresh = masterKeys({ masterKeys: testKeyring("n1"), recoveryKey: recovery.publicKey });
    await expect(restore(backup, fresh, file)).rejects.toThrow("Backup authentication failed");
    const recovering = { ...fresh, recoveryPrivate: recovery.privateKey };
    await restore(backup, recovering, file);
    const db = createDb(file, true);
    expect(await recoverKeys(db, recovering)).toBe(1);
    const vault = createVault(db, fresh);
    expect(await vault.isLocked()).toBe(false);
    const back = makeTestApp({ db, vault });
    const res = await back.app.request(`/v1/orgs/${u.orgSlug}/projects/app/envs/dev/export`, {
      headers: { authorization: `Bearer ${u.token}` },
    });
    expect(await res.json()).toEqual({ A: "new" });
    expect(
      db
        .select()
        .from(kekCanary)
        .all()
        .map((c) => c.kekId),
    ).toEqual(["n1"]);
    db.$client.close();
  });

  test("adding a recovery key later covers environments that already have a key", async () => {
    const t = makeTestApp();
    const { call } = await setup(t);
    await call("PUT", "dev/secrets/A", { value: "one" });
    const { publicKey } = generateRecoveryKey();
    const next = createVault(t.db, masterKeys({ masterKeys: t.config.masterKeys, recoveryKey: publicKey }));
    expect(await next.upkeep()).toEqual({ relocked: 1, moved: 0, failed: 0 });
    expect(t.db.select().from(environmentKeys).get()?.recoveryKeyId).toBe(publicKey);
  });
});

describe("key configuration", () => {
  const env = { HUSH_PROXY_SECRET: "p", BETTER_AUTH_SECRET: "b" };
  const kmsEnv = { ...env, HUSH_KMS_KEY: KMS_KEY, HUSH_KMS_CREDENTIALS: KMS_CREDENTIALS };

  test("needs a local key or complete KMS settings", () => {
    expect(() => loadConfig(env)).toThrow("HUSH_MASTER_KEYS");
    expect(() => loadConfig({ ...env, HUSH_KMS_KEY: KMS_KEY })).toThrow("KMS needs both");
    expect(loadConfig(kmsEnv)).toMatchObject({ masterKeys: undefined, kms: { key: KMS_KEY } });
    expect(loadConfig({ ...kmsEnv, HUSH_MASTER_KEYS: generateKeyLine("k1") }).masterKeys?.primaryId).toBe("k1");
    expect(() => loadConfig({ ...kmsEnv, HUSH_KMS_KEY: "../x" })).toThrow("HUSH_KMS_KEY must be");
    expect(() => loadConfig({ ...kmsEnv, HUSH_RECOVERY_KEY: generateRecoveryKey().privateKey })).toThrow(
      "recovery key",
    );
  });

  test("a bad credentials file is refused without quoting it", () => {
    const bad = `{"private_key": "hunter2hunter2"}`;
    expect(() => loadConfig({ ...kmsEnv, HUSH_KMS_CREDENTIALS: bad })).toThrow(
      "HUSH_KMS_CREDENTIALS is not a Google service account key",
    );
  });

  test("production wants the credentials in a file and a recovery key", () => {
    const prod = {
      ...env,
      NODE_ENV: "production",
      HUSH_UI_ORIGIN: "https://example.org",
      HUSH_DB_PATH: "/data/hush.db",
      HUSH_KMS_KEY: KMS_KEY,
    };
    expect(() => loadConfig({ ...prod, HUSH_KMS_CREDENTIALS: KMS_CREDENTIALS })).toThrow("from files");
    const file = tempFile();
    writeFileSync(file, KMS_CREDENTIALS);
    expect(() => loadConfig({ ...prod, HUSH_KMS_CREDENTIALS_FILE: file })).toThrow("HUSH_RECOVERY_KEY");
    const recovery = generateRecoveryKey().publicKey;
    expect(loadConfig({ ...prod, HUSH_KMS_CREDENTIALS_FILE: file, HUSH_RECOVERY_KEY: recovery }).recoveryKey).toBe(
      recovery,
    );
  });
});
