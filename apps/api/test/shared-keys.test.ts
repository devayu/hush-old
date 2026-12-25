import { describe, expect, test } from "bun:test";
import type {
  AuditListResponse,
  LinkSecretsResponse,
  MatrixResponse,
  SecretCopyResponse,
  SecretsListResponse,
  SharedKeysResponse,
} from "@hush/shared";
import { eq } from "drizzle-orm";
import { createApiToken } from "../src/auth/api-token";
import * as schema from "../src/db/schema";
import { eraseAccount, eraseOldProjects } from "../src/services/erase";
import { readEnvironment } from "../src/services/shared-keys";
import { type Json, makeTestApp, seedUser } from "./helpers";

async function setup(open?: Parameters<typeof makeTestApp>[0]) {
  const t = makeTestApp({ config: { signupMode: "open" }, ...open });
  const me = await seedUser(t, "me@x.dev");
  const org = `/v1/orgs/${me.orgSlug}`;
  const as =
    (token: string) =>
    async (method: string, path: string, body?: Json, headers: Record<string, string> = {}) => {
      const res = await t.app.request(path.startsWith("/v1") ? path : `${org}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
        body: body && JSON.stringify(body),
      });
      const text = await res.text();
      return {
        status: res.status,
        body: (text ? JSON.parse(text) : null) as Json,
        etag: res.headers.get("etag") ?? "",
      };
    };
  const call = as(me.token);
  const env = (project: string, name = "dev") => `/projects/${project}/envs/${name}`;
  const share = async (key: string, value: string, name = "dev") =>
    expect((await call("PUT", `${env("@shared", name)}/secrets/${key}`, { value })).status).toBeLessThan(300);
  const link = (project: string, key: string, more: Json = {}, from = key) =>
    call("POST", `${env(project)}/links`, { links: [{ key, shared: { key: from, env: "dev" } }], ...more });
  const values = async (project: string, name = "dev") => (await call("GET", `${env(project, name)}/export`)).body;
  const log = async () => ((await call("GET", "/audit?limit=100")).body as unknown as AuditListResponse).events;
  const shared = async () => (await call("GET", "/shared")).body as unknown as SharedKeysResponse;
  const revision = (project: string) =>
    t.db
      .select({ n: schema.environments.revision })
      .from(schema.environments)
      .innerJoin(schema.projects, eq(schema.projects.id, schema.environments.projectId))
      .where(eq(schema.projects.slug, project))
      .all()
      .map((r) => r.n)
      .reduce((a, b) => a + b, 0);
  const idOf = (project: string, name = "dev") => {
    const p = t.db.select().from(schema.projects).where(eq(schema.projects.slug, project)).get();
    const e = t.db
      .select()
      .from(schema.environments)
      .where(eq(schema.environments.projectId, p?.id ?? ""))
      .all()
      .find((x) => x.slug === name);
    return { orgId: me.orgId, projectId: p?.id ?? "", environmentId: e?.id ?? "" };
  };
  for (const slug of ["one", "two"]) {
    expect((await call("POST", "/projects", { slug, name: slug })).status).toBe(201);
  }
  return { t, me, as, call, env, share, link, values, log, shared, revision, idOf };
}

describe("a linked key", () => {
  test("has the shared value everywhere, and one change reaches every project", async () => {
    const s = await setup();
    await s.share("OPENAI_API_KEY", "first");
    expect((await s.link("one", "OPENAI_API_KEY")).body).toMatchObject({ linked: ["OPENAI_API_KEY"], unchanged: [] });
    expect((await s.link("two", "OPENAI_KEY", {}, "OPENAI_API_KEY")).status).toBe(200);
    expect(await s.values("one")).toEqual({ OPENAI_API_KEY: "first" });
    expect(await s.values("two")).toEqual({ OPENAI_KEY: "first" });

    const before = [s.revision("one"), s.revision("two")];
    await s.share("OPENAI_API_KEY", "second");
    expect([s.revision("one"), s.revision("two")]).toEqual(before.map((n) => n + 1));
    expect(await s.values("one")).toEqual({ OPENAI_API_KEY: "second" });
    expect((await s.call("GET", `${s.env("two")}/secrets/OPENAI_KEY`)).body).toMatchObject({
      key: "OPENAI_KEY",
      value: "second",
      version: 2,
    });
    const update = (await s.log()).find((e) => e.action === "secret.update");
    expect(update?.metadata).toMatchObject({ reached: ["one/dev", "two/dev"] });
  });

  test("a cached export is refreshed after the shared key changes", async () => {
    const s = await setup();
    await s.share("KEY", "first");
    await s.link("one", "KEY");
    const { etag } = await s.call("GET", `${s.env("one")}/export`);
    const again = () => s.call("GET", `${s.env("one")}/export`, undefined, { "if-none-match": etag });
    expect((await again()).status).toBe(304);
    await s.share("KEY", "second");
    expect(await again()).toMatchObject({ status: 200, body: { KEY: "second" } });
  });

  test("shows where it comes from in the grid and the list, and is counted", async () => {
    const s = await setup();
    await s.share("KEY", "v");
    await s.link("one", "MY_KEY", {}, "KEY");
    await s.call("PUT", `${s.env("one")}/secrets/OWN`, { value: "x" });
    const list = (await s.call("GET", `${s.env("one")}/secrets`)).body as unknown as SecretsListResponse;
    expect(list.secrets.map((r) => [r.key, r.shared])).toEqual([
      ["MY_KEY", { key: "KEY", env: "dev" }],
      ["OWN", undefined],
    ]);
    const matrix = (await s.call("GET", "/projects/one/matrix")).body as unknown as MatrixResponse;
    expect(matrix.keys.map((r) => r.key)).toEqual(["MY_KEY", "OWN"]);
    expect(matrix.keys[0]?.cells.dev?.shared).toEqual({ key: "KEY", env: "dev" });
    const { projects } = (await s.call("GET", "/projects")).body as { projects: Json[] };
    expect(JSON.stringify(projects.find((p) => p.slug === "one"))).toMatch(/"secretCount":2/);
  });

  test("cannot be written to in the project", async () => {
    const s = await setup();
    await s.share("KEY", "v");
    await s.link("one", "KEY");
    const at = `${s.env("one")}/secrets`;
    const put = await s.call("PUT", `${at}/KEY`, { value: "mine" });
    expect(put.status).toBe(409);
    expect(JSON.stringify(put.body)).toContain("comes from a shared key");
    expect((await s.call("POST", `${at}/batch`, { upsert: { KEY: "mine", OTHER: "x" } })).status).toBe(409);
    expect(await s.values("one")).toEqual({ KEY: "v" });
  });

  test("unlinking keeps the value, deleting does not", async () => {
    const s = await setup();
    await s.share("KEEP", "a");
    await s.share("DROP", "b");
    await s.link("one", "KEEP");
    await s.link("one", "DROP");
    expect((await s.call("DELETE", `${s.env("one")}/links/KEEP`)).body).toMatchObject({ key: "KEEP" });
    expect((await s.call("DELETE", `${s.env("one")}/secrets/DROP`)).status).toBeLessThan(300);
    expect(await s.values("one")).toEqual({ KEEP: "a" });
    // It is a plain key now, so the shared one no longer changes it.
    await s.share("KEEP", "changed");
    expect(await s.values("one")).toEqual({ KEEP: "a" });
    expect((await s.call("DELETE", `${s.env("one")}/links/KEEP`)).status).toBe(404);
    expect((await s.log()).filter((e) => e.action === "secret.unlink").map((e) => e.secretKey)).toEqual([
      "DROP",
      "KEEP",
    ]);
  });
});

describe("linking", () => {
  test("replaces a value only when told to, and the old one can be restored", async () => {
    const s = await setup();
    await s.share("KEY", "shared");
    const at = `${s.env("one")}/secrets`;
    await s.call("PUT", `${at}/KEY`, { value: "mine" });
    expect((await s.link("one", "KEY")).status).toBe(409);
    expect(await s.values("one")).toEqual({ KEY: "mine" });

    expect((await s.link("one", "KEY", { replace: true })).status).toBe(200);
    expect(await s.values("one")).toEqual({ KEY: "shared" });
    expect((await s.call("POST", `${at}/KEY/restore`, { version: 1 })).status).toBe(409);
    await s.call("DELETE", `${at}/KEY`);
    expect((await s.call("POST", `${at}/KEY/restore`, { version: 1 })).status).toBeLessThan(300);
    expect(await s.values("one")).toEqual({ KEY: "mine" });
  });

  test("is all or nothing, and doing it twice changes nothing", async () => {
    const s = await setup();
    await s.share("A", "a");
    const links = (...keys: string[]) =>
      s.call("POST", `${s.env("one")}/links`, { links: keys.map((key) => ({ key, shared: { key, env: "dev" } })) });
    expect((await links("A", "MISSING")).status).toBe(404);
    expect((await links("A", "A")).status).toBe(400);
    expect(await s.values("one")).toEqual({});
    await links("A");
    const { revision, ...again } = (await links("A")).body as unknown as LinkSecretsResponse;
    expect(again).toEqual({ linked: [], unchanged: ["A"] });
    expect(revision).toBe(s.revision("one"));
  });

  test("only takes shared keys of the same org", async () => {
    const s = await setup();
    const them = await seedUser(s.t, "them@x.dev");
    const theirs = s.as(them.token);
    const other = `/v1/orgs/${them.orgSlug}`;
    await theirs("PUT", `${other}/projects/@shared/envs/dev/secrets/THEIRS`, { value: "secret" });
    expect((await s.link("one", "THEIRS")).status).toBe(404);
    expect((await s.call("GET", `${other}/shared`)).status).toBe(404);
    expect((await s.shared()).keys).toEqual([]);
  });
});

describe("a shared key", () => {
  test("cannot be deleted while a project uses it", async () => {
    const s = await setup();
    await s.share("KEY", "v");
    await s.link("one", "KEY");
    const at = `${s.env("@shared")}/secrets`;
    const refused = await s.call("DELETE", `${at}/KEY`);
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toContain("one/dev");
    expect((await s.call("POST", `${at}/batch`, { upsert: {}, delete: ["KEY"] })).status).toBe(409);
    expect(await s.values("one")).toEqual({ KEY: "v" });

    await s.call("DELETE", "/projects/one");
    expect((await s.shared()).keys[0]?.usedBy).toEqual([]);
    expect((await s.call("DELETE", `${at}/KEY`)).status).toBeLessThan(300);
    expect((await s.shared()).keys).toEqual([]);
  });

  test("tells who uses it and who read it last", async () => {
    const s = await setup();
    await s.share("KEY", "v");
    await s.share("UNREAD", "v");
    await s.link("one", "KEY");
    await s.link("two", "ALIAS", {}, "KEY");
    const key = async (name: string) => (await s.shared()).keys.find((k) => k.key === name);
    expect((await key("KEY"))?.usedBy).toEqual([
      { project: "one", env: "dev", key: "KEY", sharedEnv: "dev" },
      { project: "two", env: "dev", key: "ALIAS", sharedEnv: "dev" },
    ]);
    expect((await key("KEY"))?.lastRead).toBeNull();

    const { etag } = await s.call("GET", `${s.env("one")}/export`);
    expect((await key("KEY"))?.lastRead).toMatchObject({ project: "one", env: "dev", by: "test" });
    await s.call("GET", `${s.env("two")}/secrets/ALIAS`);
    expect((await key("KEY"))?.lastRead).toMatchObject({ project: "two" });
    // The command asks whether its copy is still good, and uses it: that is a read too.
    await s.call("GET", `${s.env("one")}/export`, undefined, { "if-none-match": etag });
    expect((await key("KEY"))?.lastRead).toMatchObject({ project: "one" });
    expect((await key("UNREAD"))?.lastRead).toBeNull();
    expect((await s.log()).find((e) => e.action === "secrets.export")?.metadata).toMatchObject({ shared: ["KEY"] });
  });
});

describe("the hidden project", () => {
  test("is in no list and no limit, and only its secrets can be reached", async () => {
    const s = await setup();
    expect((await s.shared()).environments.map((e) => e.slug)).toEqual(["dev", "staging", "prod"]);
    await s.share("KEY", "v");
    const { projects } = (await s.call("GET", "/projects")).body as { projects: { slug: string }[] };
    expect(projects.map((p) => p.slug).sort()).toEqual(["one", "two"]);
    const closed: [string, string, Json?][] = [
      ["GET", ""],
      ["PATCH", "", { name: "x" }],
      ["DELETE", ""],
      ["GET", "/matrix"],
      ["POST", "/envs", { slug: "qa", name: "QA" }],
      ["DELETE", "/envs/dev"],
      ["GET", "/envs/dev/export"],
      ["POST", "/envs/dev/links", { links: [{ key: "B", shared: { key: "KEY", env: "dev" } }] }],
      ["POST", "/envs/dev/secrets/copy", { fromProject: "one", fromEnv: "dev" }],
    ];
    for (const [method, path, body] of closed) {
      expect([method, path, (await s.call(method, `/projects/@shared${path}`, body)).status]).toEqual([
        method,
        path,
        404,
      ]);
    }
    for (const slug of ["shared", "@shared"]) {
      expect((await s.call("POST", "/projects", { slug, name: "x" })).status).toBe(400);
    }
  });

  test("a token for one project reads what is linked there, and nothing else", async () => {
    const s = await setup();
    await s.share("LINKED", "yes");
    await s.share("PRIVATE", "no");
    await s.link("one", "LINKED");
    const { projectId } = s.idOf("one");
    const { token } = createApiToken(s.t.db, {
      orgId: s.me.orgId,
      userId: s.me.userId,
      name: "one only",
      scope: "write",
      projectId,
    });
    const limited = s.as(token);
    expect((await limited("GET", `${s.env("one")}/export`)).body).toEqual({ LINKED: "yes" });
    const closed: [string, string, Json?][] = [
      ["GET", "/shared"],
      ["GET", `${s.env("@shared")}/secrets`],
      ["GET", `${s.env("@shared")}/secrets/PRIVATE`],
      ["PUT", `${s.env("@shared")}/secrets/LINKED`, { value: "x" }],
      ["POST", `${s.env("one")}/links`, { links: [{ key: "PRIVATE", shared: { key: "PRIVATE", env: "dev" } }] }],
    ];
    for (const [method, path, body] of closed) {
      expect([method, path, (await limited(method, path, body)).status]).toEqual([method, path, 404]);
    }
    // Copying a link would give another environment lasting access, so it stays behind.
    const copy = await limited("POST", `${s.env("one", "staging")}/secrets/copy`, {
      fromProject: "one",
      fromEnv: "dev",
    });
    expect(copy.body).toMatchObject({ copied: [], skipped: ["LINKED"] });
  });

  test("a read token cannot change a shared key or a link", async () => {
    const s = await setup();
    await s.share("KEY", "v");
    await s.link("one", "KEY");
    const { token } = createApiToken(s.t.db, { orgId: s.me.orgId, userId: s.me.userId, name: "r", scope: "read" });
    const read = s.as(token);
    expect((await read("GET", "/shared")).status).toBe(200);
    expect((await read("PUT", `${s.env("@shared")}/secrets/KEY`, { value: "x" })).status).toBe(403);
    expect((await read("DELETE", `${s.env("one")}/links/KEY`)).status).toBe(403);
    expect((await read("DELETE", `${s.env("one")}/secrets/KEY`)).status).toBe(403);
  });
});

test("copying an environment copies its links as links, and leaves links in the target alone", async () => {
  const s = await setup();
  await s.share("KEY", "shared");
  await s.share("OTHER", "other");
  await s.link("one", "KEY");
  await s.link("one", "OTHER");
  await s.call("PUT", `${s.env("one")}/secrets/OWN`, { value: "own" });
  await s.link("two", "OTHER", {}, "KEY");
  const res = await s.call("POST", `${s.env("two")}/secrets/copy`, {
    fromProject: "one",
    fromEnv: "dev",
    overwrite: true,
  });
  expect(res.body as unknown as SecretCopyResponse).toMatchObject({ copied: ["KEY", "OWN"], skipped: ["OTHER"] });
  await s.share("KEY", "changed");
  expect(await s.values("two")).toEqual({ KEY: "changed", OTHER: "changed", OWN: "own" });
});

test("the database refuses links that the code should never make", async () => {
  const s = await setup();
  await s.share("KEY", "v");
  await s.link("one", "KEY");
  await s.call("PUT", `${s.env("two")}/secrets/OWN`, { value: "x" });
  const them = await seedUser(s.t, "them@x.dev");
  const rows = s.t.db.select().from(schema.secrets).all();
  const [source, own] = [rows.find((r) => r.key === "KEY"), rows.find((r) => r.key === "OWN")];
  if (!source || !own) throw new Error("not saved");
  const insert = (over: Partial<typeof schema.secretLinks.$inferInsert>) => () =>
    s.t.db
      .insert(schema.secretLinks)
      .values({
        id: crypto.randomUUID(),
        ...s.idOf("two"),
        key: "NEW",
        sourceSecretId: source.id,
        createdByType: "system",
        createdByName: "test",
        createdAt: new Date(),
        ...over,
      })
      .run();
  expect(insert({ sourceSecretId: own.id })).toThrow("not a shared key of this org");
  expect(insert({ orgId: them.orgId })).toThrow("not a shared key of this org");
  expect(insert({ projectId: s.idOf("one").projectId })).toThrow("not an environment of this org");
  expect(insert({ ...s.idOf("@shared") })).toThrow("not an environment of this org");
  expect(insert({ key: "OWN" })).toThrow("has a value of its own");
  expect(insert({})).not.toThrow();
  expect(() => s.t.db.update(schema.secretLinks).set({ key: "X" }).run()).toThrow("make a new one");
  expect(() =>
    s.t.db
      .insert(schema.secrets)
      .values({ ...own, id: "x", key: "NEW" })
      .run(),
  ).toThrow("the key is a link");
  await s.values("one");
  expect(() => s.t.db.update(schema.auditSharedKeys).set({ version: 9 }).run()).toThrow("append-only");
  expect(() => s.t.db.delete(schema.auditSharedKeys).run()).toThrow("append-only");
});

test("a key linked while the key service answers is opened too", async () => {
  const s = await setup();
  await s.share("DEV", "d");
  await s.share("PROD", "p", "prod");
  await s.link("one", "DEV");
  const ref = s.idOf("one");
  const real = s.t.vault;
  let asked = 0;
  const slow: typeof real = {
    ...real,
    read: async (refs, fn) => {
      if (asked++ === 0) {
        const links = [{ key: "PROD", shared: { key: "PROD", env: "prod" } }];
        expect((await s.call("POST", `${s.env("one")}/links`, { links })).status).toBe(200);
      }
      return real.read(refs, fn);
    },
  };
  expect(await readEnvironment(s.t.db, slow, ref, () => "read")).toBe("read");
  expect(asked).toBe(2);
});

test("shared keys go with the account, and links with their project", async () => {
  const s = await setup();
  await s.share("KEY", "v");
  await s.link("one", "KEY");
  await s.link("two", "KEY");
  await s.values("two");
  await s.call("DELETE", "/projects/one");
  expect(eraseOldProjects(s.t.db, Date.now() + 31 * 86_400_000)).toBe(1);
  expect(s.t.db.select().from(schema.secretLinks).all()).toHaveLength(1);
  expect(await s.values("two")).toEqual({ KEY: "v" });
  eraseAccount(s.t.db, s.me.userId, "admin");
  for (const table of [schema.secretLinks, schema.auditSharedKeys, schema.secrets, schema.projects]) {
    expect(s.t.db.select().from(table).all()).toEqual([]);
  }
});
