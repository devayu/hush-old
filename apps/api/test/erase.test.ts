import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { count, eq } from "drizzle-orm";
import { createDb } from "../src/db/client";
import * as schema from "../src/db/schema";
import { writeAuditRow } from "../src/services/audit";
import { eraseOldProjects } from "../src/services/erase";
import { browser, fakeMailer, makeTestApp, seedUser, TEST_PASSWORD, type TestApp } from "./helpers";

const PASSWORD = { password: TEST_PASSWORD };

async function people() {
  const mail = fakeMailer();
  const first = makeTestApp({ config: { signupMode: "open" } });
  const me = await seedUser(first, "me@x.dev");
  const them = await seedUser(first, "them@x.dev");
  const t = makeTestApp({ db: first.db, config: first.config, mailer: mail.mailer });
  const fill = async (who: typeof me) => {
    const b = browser(t, who.cookie);
    expect((await b.post(`/v1/orgs/${who.orgSlug}/projects`, { slug: "app", name: "App" })).status).toBe(201);
    const batch = `/v1/orgs/${who.orgSlug}/projects/app/envs/dev/secrets/batch`;
    for (const v of ["one", "two"]) expect((await b.post(batch, { upsert: { KEY: v } })).status).toBe(200);
    await b.signIn(who === me ? "me@x.dev" : "them@x.dev");
    return b;
  };
  return { t, me, them, mine: await fill(me), theirs: await fill(them), mail };
}

/** Every table that holds something about `needles`. */
function traces(t: TestApp, needles: string[]) {
  const tables = t.db.$client.query("SELECT name FROM sqlite_master WHERE type = 'table'").values().flat() as string[];
  return tables.filter((name) => {
    const text = JSON.stringify(t.db.$client.query(`SELECT * FROM "${name}"`).all());
    return needles.some((n) => text.includes(n));
  });
}

test("deleting an account leaves nothing behind but one row in the log, and nobody else is touched", async () => {
  const { t, me, them, mine, theirs, mail } = await people();
  expect(traces(t, [me.userId, me.orgId, "me@x.dev"]).length).toBeGreaterThan(6);
  const before = traces(t, [them.userId]);

  expect((await mine.post("/v1/me/delete")).status).toBe(400);
  expect((await mine.post("/v1/me/delete", { password: "not-it" })).status).toBe(403);
  expect(await mine.signedIn()).toBe(true);
  expect((await mine.post("/v1/me/delete", PASSWORD)).status).toBe(204);

  expect(await mine.signedIn()).toBe(false);
  expect((await browser(t).signIn("me@x.dev")).status).toBe(401);
  const bearer = { headers: { authorization: `Bearer ${me.token}` } };
  expect((await t.app.request("/v1/me", bearer)).status).toBe(401);
  expect(mail.notices).toEqual([{ to: "me@x.dev", kind: "account_deleted" }]);

  // The failed sign-in just above is for an address without an account, so it is logged like any other.
  expect(traces(t, [me.orgId])).toEqual([]);
  expect(traces(t, [me.userId])).toEqual(["audit_log"]);
  const log = t.db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "user.delete")).all();
  expect(log).toMatchObject([{ orgId: "-", target: me.userId, actorName: "user", ip: null }]);

  expect(traces(t, [them.userId])).toEqual(before);
  await theirs.post("/v1/me/confirm-reveals", { password: TEST_PASSWORD });
  expect((await theirs.reveal(`/v1/orgs/${them.orgSlug}/projects/app/envs/dev/secrets/KEY`)).value).toBe("two");
});

test("an API token cannot delete the account it belongs to", async () => {
  const { t, me } = await people();
  const res = await t.app.request("/v1/me/delete", {
    method: "POST",
    headers: { authorization: `Bearer ${me.token}` },
  });
  expect(res.status).toBe(403);
});

test("an org with other people in it stays, and cannot lose its only owner", async () => {
  const { t, me, them, mine } = await people();
  const join = (role: "owner" | "member") =>
    t.db.insert(schema.orgMembers).values({ orgId: me.orgId, userId: them.userId, role, createdAt: new Date() }).run();
  join("member");
  expect((await mine.post("/v1/me/delete", PASSWORD)).status).toBe(409);
  expect(await mine.signedIn()).toBe(true);
  t.db.delete(schema.orgMembers).where(eq(schema.orgMembers.userId, them.userId)).run();
  join("owner");
  expect((await mine.post("/v1/me/delete", PASSWORD)).status).toBe(204);
  expect(t.db.select({ n: count() }).from(schema.projects).get()?.n).toBe(2);
});

test("the log of an org that exists still cannot be deleted", async () => {
  const { t, me } = await people();
  const wipe = (orgId: string) => t.db.delete(schema.auditLog).where(eq(schema.auditLog.orgId, orgId)).run();
  expect(() => wipe(me.orgId)).toThrow();
  // Rows that belong to no org, such as a refused token.
  writeAuditRow(t.db, { orgId: "-", actorType: "system", action: "token.auth_failed" });
  expect(() => wipe("-")).toThrow();
});

test("deleted projects are erased after 30 days", async () => {
  const { t, me, them, mine } = await people();
  await t.app.request(`/v1/orgs/${me.orgSlug}/projects/app`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${me.token}` },
  });
  expect((await mine.get(`/v1/orgs/${me.orgSlug}/projects/app`)).status).toBe(404);
  const day = 86_400_000;
  expect(eraseOldProjects(t.db, Date.now() + 29 * day)).toBe(0);
  expect(eraseOldProjects(t.db, Date.now() + 31 * day)).toBe(1);
  expect(t.db.select().from(schema.secretVersions).all()).toMatchObject([{ orgId: them.orgId }]);
});

test("deleted bytes do not stay in the database file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hush-erase-"));
  try {
    const file = join(dir, "h.db");
    const t = makeTestApp({ db: createDb(file) });
    const s = await seedUser(t, "me@x.dev");
    const b = browser(t, s.cookie);
    await b.post(`/v1/orgs/${s.orgSlug}/projects`, { slug: "app", name: "App" });
    await b.post(`/v1/orgs/${s.orgSlug}/projects/app/envs/dev/secrets/batch`, { upsert: { MARKER_KEY: "x" } });
    const sealed = t.db.select().from(schema.secrets).get()?.ciphertext as Buffer;
    t.db.$client.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    expect(readFileSync(file).includes(sealed)).toBe(true);
    expect((await b.post("/v1/me/delete", PASSWORD)).status).toBe(204);
    expect(readFileSync(file).includes(sealed)).toBe(false);
    expect(readFileSync(`${file}-wal`).includes(sealed)).toBe(false);
    expect(readFileSync(file).includes("MARKER_KEY")).toBe(false);
    t.db.$client.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
