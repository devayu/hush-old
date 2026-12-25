import { afterEach, describe, expect, test } from "bun:test";
import {
  type AuditListResponse,
  type ProjectDetailResponse,
  VERCEL_KEPT,
  type VercelStatusResponse,
} from "@hush/shared";
import { eq } from "drizzle-orm";
import { loadConfig } from "../src/config";
import {
  environments,
  vercelConnections,
  vercelLinks,
  vercelTargets,
  vercelVars,
  verification,
} from "../src/db/schema";
import type { Logger } from "../src/log";
import { createVercelClient } from "../src/vercel/client";
import { type FakeVercel, fakeVercel, VERCEL } from "./fake-vercel";
import { fakeMailer, type Json, makeTestApp, proxyHeaders, seedUser, sessionBody, TEST_PASSWORD } from "./helpers";

const running: FakeVercel[] = [];
afterEach(() => {
  for (const v of running.splice(0)) v.stop();
});

async function setup() {
  const vercel = fakeVercel();
  running.push(vercel);
  const mail = fakeMailer();
  const logs: string[] = [];
  const write = (msg: string, fields?: object) => void logs.push(JSON.stringify({ msg, ...fields }));
  const log = { debug: write, info: write, warn: write, error: write } as unknown as Logger;
  // With a mailer, a sign-up waits for an emailed code. This app has none, and shares the database.
  const base = makeTestApp({
    config: { signupMode: "open", vercel: { ...VERCEL, apiUrl: vercel.url, siteUrl: vercel.url } },
  });
  const t = makeTestApp({ db: base.db, config: base.config, mailer: mail.mailer, log });
  const user = await seedUser(base, "ana@a.dev");
  const as = (cookie: string) => async (method: string, path: string, body?: Json) => {
    const res = await t.app.request(path, {
      method,
      headers: proxyHeaders({ cookie }),
      body: body && (await sessionBody(t, cookie, method, path, body)),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Json };
  };
  const call = as(user.cookie);
  const org = `/v1/orgs/${user.orgSlug}`;
  const sync = t.vercel?.sync;
  if (!sync) throw new Error("Vercel is not configured");

  async function start(): Promise<string> {
    const res = await call("POST", `${org}/vercel/connect`, { password: TEST_PASSWORD });
    expect(res.status).toBe(200);
    return new URL(res.body.url as string).searchParams.get("state") ?? "";
  }
  async function connect() {
    const state = await start();
    const { code, installationId } = vercel.install();
    const res = await call("POST", "/v1/vercel/complete", { code, state });
    return { ...res, installationId };
  }
  async function makeProject(slug: string, prod: Record<string, string> = {}) {
    expect((await call("POST", `${org}/projects`, { slug, name: slug })).status).toBe(201);
    if (Object.keys(prod).length) await put(slug, "prod", prod);
  }
  async function put(slug: string, env: string, set: Record<string, string>, remove: string[] = []) {
    const res = await call("POST", `${org}/projects/${slug}/envs/${env}/secrets/batch`, {
      upsert: set,
      delete: remove,
    });
    expect(res.status).toBe(200);
  }
  const link = (slug: string, vercelProject: string, targets: Json = {}, dryRun = false) =>
    call("PUT", `${org}/projects/${slug}/vercel`, {
      vercelProject,
      targets: { production: "prod", preview: null, development: null, ...targets },
      dryRun,
    });
  const status = async () => (await call("GET", `${org}/vercel`)).body as unknown as VercelStatusResponse;
  const hook = (type: string, payload: object, secret?: string) =>
    t.app.request("/vercel/webhook", vercel.event(type, payload, secret));
  const audit = async () => ((await call("GET", `${org}/audit?limit=100`)).body as unknown as AuditListResponse).events;
  /** Lets a target that waits after a failure be tried now. */
  const skipWait = () => t.db.update(vercelTargets).set({ nextAttemptAt: null }).run();
  return {
    t,
    base,
    vercel,
    mail,
    logs,
    user,
    as,
    call,
    org,
    sync,
    start,
    connect,
    makeProject,
    put,
    link,
    status,
    hook,
    audit,
    skipWait,
  };
}

const envOf = (p: { env: { key: string; value?: string; target?: unknown }[] }) =>
  Object.fromEntries(p.env.map((e) => [`${[e.target].flat().join("+")}:${e.key}`, e.value]));

describe("connecting", () => {
  test("needs proof, then works once and only for the person who started", async () => {
    const s = await setup();
    expect((await s.status()).connection).toBeNull();
    expect((await s.call("POST", `${s.org}/vercel/connect`, {})).status).toBe(400);
    expect((await s.call("POST", `${s.org}/vercel/connect`, { password: "wrong-password" })).status).toBe(403);

    const state = await s.start();
    expect(JSON.stringify(s.t.db.select().from(verification).all())).not.toContain(state);
    const { code } = s.vercel.install();
    const other = await seedUser(s.base, "bob@b.dev");
    expect((await s.as(other.cookie)("POST", "/v1/vercel/complete", { code, state })).status).toBe(409);
    const done = await s.call("POST", "/v1/vercel/complete", { code, state });
    expect(done).toMatchObject({ status: 200, body: { org: s.user.orgSlug } });
    expect((await s.call("POST", "/v1/vercel/complete", { code, state })).status).toBe(409);

    expect((await s.status()).connection).toMatchObject({ team: "Acme", broken: false, addNew: true });
    expect(s.mail.alerts.at(-1)).toMatchObject({ kind: "vercel_connected", details: { team: "Acme" } });
    expect((await s.audit())[0]).toMatchObject({ action: "vercel.connect", metadata: { team: "Acme" } });
  });

  test("a wrong or old state ends the attempt before Vercel is asked", async () => {
    const s = await setup();
    await s.start();
    const { code } = s.vercel.install();
    expect((await s.call("POST", "/v1/vercel/complete", { code, state: "made-up" })).status).toBe(409);
    const state = await s.start();
    s.t.db
      .update(verification)
      .set({ expiresAt: new Date(Date.now() - 1) })
      .run();
    expect((await s.call("POST", "/v1/vercel/complete", { code, state })).status).toBe(409);
    expect(s.vercel.calls).toEqual([]);
  });

  test("one Vercel installation belongs to one org, and one org to one team", async () => {
    const s = await setup();
    const { installationId } = await s.connect();
    const bob = await seedUser(s.base, "bob@b.dev");
    s.t.db.update(vercelConnections).set({ orgId: bob.orgId }).run();
    const state = await s.start();
    const again = s.vercel.install();
    // Vercel hands out the same installation when it already exists.
    s.t.db.update(vercelConnections).set({ installationId: again.installationId }).run();
    expect(again.installationId).not.toBe(installationId);
    const taken = await s.call("POST", "/v1/vercel/complete", { code: again.code, state });
    expect(taken.status).toBe(409);

    s.t.db.update(vercelConnections).set({ orgId: s.user.orgId }).run();
    s.vercel.state.team = { id: "team_2", name: "Other" };
    const second = await s.connect();
    expect(second.status).toBe(409);
    expect(JSON.stringify(second.body)).toContain("Disconnect it first");
    expect((await s.status()).connection?.team).toBe("Acme");
  });

  test("connecting the same team again keeps the links and sends everything again", async () => {
    const s = await setup();
    const first = await s.connect();
    const shop = s.vercel.addProject("shop");
    await s.makeProject("shop", { A: "1" });
    await s.link("shop", shop.id);
    await s.sync.run();
    // Removing the integration in Vercel takes its variables along.
    s.vercel.uninstall(first.installationId);
    shop.env.length = 0;
    expect(
      (await s.hook("integration-configuration.removed", { configuration: { id: first.installationId } })).status,
    ).toBe(204);
    expect(await s.status()).toMatchObject({ connection: { broken: true }, links: [{ project: "shop" }] });
    expect(s.mail.alerts.at(-1)?.kind).toBe("vercel_lost");

    expect((await s.connect()).status).toBe(200);
    await s.sync.run();
    expect(envOf(shop)).toEqual({ "production:A": "1" });
    expect((await s.status()).connection?.broken).toBe(false);
  });

  test("still owns what it sent under an earlier installation", async () => {
    const s = await setup();
    const first = await s.connect();
    const shop = s.vercel.addProject("shop");
    await s.makeProject("shop", { A: "1", B: "1" });
    await s.link("shop", shop.id);
    await s.sync.run();
    s.vercel.uninstall(first.installationId);
    await s.hook("integration-configuration.removed", { configuration: { id: first.installationId } });
    await s.put("shop", "prod", { A: "2" }, ["B"]);
    expect((await s.status()).links[0]?.targets[0]?.status).toBe("paused");
    await s.connect();
    await s.sync.run();
    expect(envOf(shop)).toEqual({ "production:A": "2" });
    expect((await s.status()).links[0]?.targets[0]?.skipped).toEqual([]);
  });

  test("a personal account has no team", async () => {
    const s = await setup();
    s.vercel.state.team = null;
    expect((await s.connect()).status).toBe(200);
    expect((await s.status()).connection?.team).toBe("Personal account");
    await s.hook("project.created", { team: null, user: { id: "usr_other" }, project: { id: "prj_x", name: "nope" } });
    await s.hook("project.created", { team: null, user: { id: "usr_1" }, project: { id: "prj_y", name: "mine" } });
    expect((await s.status()).links.map((l) => l.project)).toEqual(["mine"]);
  });

  test("no token may touch it, and no outsider sees it", async () => {
    const s = await setup();
    await s.connect();
    await s.makeProject("shop");
    const bearer = { authorization: `Bearer ${s.user.token}`, "content-type": "application/json" };
    const routes = [
      ["GET", "/vercel"],
      ["POST", "/vercel/connect"],
      ["PATCH", "/vercel"],
      ["DELETE", "/vercel"],
      ["GET", "/vercel/projects"],
      ["POST", "/vercel/import"],
      ["POST", "/vercel/sync"],
      ["PUT", "/projects/shop/vercel"],
      ["DELETE", "/projects/shop/vercel"],
    ] as const;
    const bob = await seedUser(s.base, "bob@b.dev");
    for (const [method, path] of routes) {
      const body = method === "GET" ? undefined : "{}";
      const url = `${s.org}${path}`;
      expect((await s.t.app.request(url, { method, body })).status).toBe(401);
      expect((await s.t.app.request(url, { method, headers: bearer, body })).status).toBe(403);
      const crossed = await s.t.app.request(url, { method, headers: proxyHeaders({ cookie: bob.cookie }), body });
      expect(crossed.status).toBe(404);
    }
    const complete = await s.t.app.request("/v1/vercel/complete", { method: "POST", headers: bearer, body: "{}" });
    expect(complete.status).toBe(403);
    expect((await s.status()).connection).not.toBeNull();
  });

  test("disconnecting leaves the variables in Vercel", async () => {
    const s = await setup();
    await s.connect();
    const shop = s.vercel.addProject("shop");
    await s.makeProject("shop", { A: "1" });
    await s.link("shop", shop.id);
    await s.sync.run();
    expect((await s.call("DELETE", `${s.org}/vercel`)).status).toBe(204);
    expect(envOf(shop)).toEqual({ "production:A": "1" });
    expect(await s.status()).toEqual({ connection: null, links: [] });
    expect(s.t.db.select().from(vercelVars).all()).toEqual([]);
  });
});

describe("projects", () => {
  test("a new Vercel project becomes a linked hush project", async () => {
    const s = await setup();
    await s.connect();
    const made = s.vercel.addProject("My_Shop.v2");
    const payload = { team: { id: "team_1" }, user: { id: "usr_1" }, project: { id: made.id, name: made.name } };
    expect((await s.hook("project.created", payload)).status).toBe(204);
    // Vercel may send the same event twice.
    expect((await s.hook("project.created", payload)).status).toBe(204);
    const { links } = await s.status();
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      project: "my-shop-v2",
      vercelProject: { id: made.id, name: "My_Shop.v2" },
      targets: [
        { target: "production", env: "prod" },
        { target: "preview", env: "staging" },
      ],
    });
    const events = (await s.audit()).filter((e) => e.actorName === "Vercel");
    expect(events.map((e) => e.action).sort()).toEqual(["project.create", "vercel.link"]);

    // From here a change needs nothing else.
    await s.put("my-shop-v2", "prod", { API_KEY: "live" });
    await s.put("my-shop-v2", "staging", { API_KEY: "test" });
    await s.put("my-shop-v2", "dev", { API_KEY: "local" });
    await s.sync.run();
    expect(envOf(made)).toEqual({ "production:API_KEY": "live", "preview:API_KEY": "test" });
    expect(made.env.every((e) => e.type === "sensitive")).toBe(true);
  });

  test("ignores forged, foreign and unwanted events", async () => {
    const s = await setup();
    await s.connect();
    const project = { id: "prj_1", name: "shop" };
    const mine = { team: { id: "team_1" }, project };
    expect((await s.hook("project.created", mine, "other-secret")).status).toBe(401);
    expect((await s.t.app.request("/vercel/webhook", { method: "POST", body: "{}" })).status).toBe(401);
    expect((await s.hook("project.created", { team: { id: "team_9" }, project })).status).toBe(204);
    expect((await s.hook("deployment.created", mine)).status).toBe(204);
    expect((await s.hook("project.created", {})).status).toBe(204);
    await s.call("PATCH", `${s.org}/vercel`, { addNew: false });
    expect((await s.hook("project.created", mine)).status).toBe(204);
    expect((await s.status()).links).toEqual([]);
  });

  test("a matching name never sends secrets that are already in hush", async () => {
    const s = await setup();
    await s.connect();
    await s.makeProject("shop", { A: "1" });
    await s.makeProject("empty");
    const shop = s.vercel.addProject("shop");
    const empty = s.vercel.addProject("empty");
    const tokens = s.vercel.addProject("tokens");
    const res = await s.call("POST", `${s.org}/vercel/import`, { projects: [shop.id, empty.id, tokens.id, "prj_404"] });
    expect(res.body).toEqual({ added: ["empty"], taken: ["shop", "tokens"] });
    await s.sync.run();
    expect(shop.env).toEqual([]);
  });

  test("follows a rename and a removal in Vercel", async () => {
    const s = await setup();
    await s.connect();
    const shop = s.vercel.addProject("shop");
    await s.makeProject("shop");
    await s.link("shop", shop.id);
    const team = { id: "team_1" };
    await s.hook("project.renamed", { team, project: { id: shop.id, name: "store" } });
    expect((await s.status()).links[0]?.vercelProject.name).toBe("store");
    await s.hook("project.removed", { team, project: { id: shop.id, name: "store" } });
    expect((await s.status()).links).toEqual([]);
    expect((await s.call("GET", `${s.org}/projects/shop`)).status).toBe(200);
  });

  test("deleting a hush project frees the Vercel project", async () => {
    const s = await setup();
    await s.connect();
    const shop = s.vercel.addProject("shop");
    await s.makeProject("shop", { A: "1" });
    await s.link("shop", shop.id);
    await s.call("DELETE", `${s.org}/projects/shop`);
    await s.sync.run();
    expect(shop.env).toEqual([]);
    expect(s.t.db.select().from(vercelLinks).all()).toEqual([]);
    await s.makeProject("shop");
    expect((await s.link("shop", shop.id)).status).toBe(200);
  });

  test("shows what a link would change before it is made", async () => {
    const s = await setup();
    await s.connect();
    await s.makeProject("shop", { NEW: "1", OLD: "2", SHARED: "3" });
    const shop = s.vercel.addProject("shop", [
      { key: "OLD", value: "theirs" },
      { key: "SHARED", target: ["production", "preview"], value: "theirs" },
    ]);
    const plan = await s.link("shop", shop.id, {}, true);
    expect(plan.body).toMatchObject({
      targets: [{ target: "production", env: "prod", create: ["NEW", "OLD", "SHARED"], update: [], skipped: [] }],
    });
    expect((await s.status()).links).toEqual([]);

    expect((await s.link("shop", "prj_404")).status).toBe(409);
    expect((await s.link("shop", shop.id, { preview: "nope" })).status).toBe(400);
    expect((await s.link("shop", shop.id, { production: null })).status).toBe(400);
    expect((await s.link("shop", shop.id)).status).toBe(200);
    await s.makeProject("two");
    expect((await s.link("two", shop.id)).status).toBe(409);

    await s.sync.run();
    expect(envOf(shop)).toEqual({
      "production:OLD": "theirs",
      "production+preview:SHARED": "theirs",
      "production:NEW": "1",
    });
    const detail = (await s.call("GET", `${s.org}/projects/shop`)).body as unknown as ProjectDetailResponse;
    expect(detail.vercel?.targets[0]).toMatchObject({
      status: "ok",
      error: null,
      skipped: [
        { key: "OLD", reason: VERCEL_KEPT },
        { key: "SHARED", reason: VERCEL_KEPT },
      ],
    });
    const token = await s.t.app.request(`${s.org}/projects/shop`, {
      headers: { authorization: `Bearer ${s.user.token}` },
    });
    expect(((await token.json()) as ProjectDetailResponse).vercel).toBeNull();
  });
});

describe("sync", () => {
  async function linked(prod: Record<string, string> = { A: "1", B: "2" }) {
    const s = await setup();
    const { installationId } = await s.connect();
    const shop = s.vercel.addProject("shop");
    await s.makeProject("shop", prod);
    expect((await s.link("shop", shop.id)).status).toBe(200);
    await s.sync.run();
    const target = async () => (await s.status()).links[0]?.targets[0];
    return { ...s, shop, target, installationId };
  }

  test("sends only what changed and removes only what hush put there", async () => {
    const s = await linked();
    expect(envOf(s.shop)).toEqual({ "production:A": "1", "production:B": "2" });
    s.shop.env.push({ id: "env_theirs", key: "THEIRS", type: "plain", target: ["production"], value: "x" });
    // Edited by hand in Vercel: hush leaves it until it changes in hush.
    const a = s.shop.env.find((e) => e.key === "A");
    if (a) a.value = "by hand";
    await s.put("shop", "prod", { C: "3" }, ["B"]);
    await s.sync.run();
    expect(envOf(s.shop)).toEqual({ "production:A": "by hand", "production:C": "3", "production:THEIRS": "x" });

    const row = (await s.audit()).find((e) => e.action === "vercel.sync");
    expect(row).toMatchObject({
      group: "reveals",
      actorType: "system",
      projectSlug: "shop",
      environmentSlug: "prod",
      metadata: { sent: ["C"], removed: ["B"], target: "production", vercelProject: "shop" },
    });
    expect((await s.call("POST", `${s.org}/vercel/sync`)).status).toBe(204);
    await s.sync.run();
    expect(envOf(s.shop)["production:A"]).toBe("1");
  });

  test("nothing changed means no calls to Vercel", async () => {
    const s = await linked();
    const before = s.vercel.calls.length;
    await s.sync.run();
    expect(s.vercel.calls.length).toBe(before);
  });

  test("a shared key reaches Vercel, and so does a link that replaces a value of the same version", async () => {
    const s = await setup();
    await s.connect();
    await s.makeProject("web", { API_KEY: "mine" });
    const site = s.vercel.addProject("site");
    await s.link("web", site.id);
    await s.sync.run();
    const sent = () => site.env.map((e) => [e.key, e.value]);
    expect(sent()).toEqual([["API_KEY", "mine"]]);

    // Version 1 as well, so only the id of the secret tells them apart.
    await s.put("@shared", "prod", { API_KEY: "shared" });
    const links = { links: [{ key: "API_KEY", shared: { key: "API_KEY", env: "prod" } }], replace: true };
    expect((await s.call("POST", `${s.org}/projects/web/envs/prod/links`, links)).status).toBe(200);
    await s.sync.run();
    expect(sent()).toEqual([["API_KEY", "shared"]]);

    await s.put("@shared", "prod", { API_KEY: "newer" });
    await s.sync.run();
    expect(sent()).toEqual([["API_KEY", "newer"]]);
    const row = (await s.audit()).find((e) => e.action === "vercel.sync");
    expect(row?.metadata).toMatchObject({ sent: ["API_KEY"], shared: ["API_KEY"] });
    const used = (await s.call("GET", `${s.org}/shared`)).body as { keys: { lastRead: Json }[] };
    expect(used.keys[0]?.lastRead).toMatchObject({ project: "web", env: "prod", by: "Vercel sync" });
  });

  test("a write through the API starts it", async () => {
    const s = await linked();
    await s.put("shop", "prod", { A: "new" });
    for (let i = 0; i < 100 && envOf(s.shop)["production:A"] !== "new"; i++) await Bun.sleep(20);
    expect(envOf(s.shop)["production:A"]).toBe("new");
  });

  test("a change made while Vercel is answering is sent too", async () => {
    const s = await linked();
    s.vercel.state.beforeSave = async () => {
      s.vercel.state.beforeSave = undefined;
      await s.put("shop", "prod", { A: "3" });
    };
    await s.put("shop", "prod", { A: "2" });
    await s.sync.run();
    expect(envOf(s.shop)["production:A"]).toBe("3");
    expect((await s.target())?.status).toBe("ok");
  });

  test("unlinking while Vercel is answering stops there", async () => {
    const s = await linked({ A: "1" });
    s.vercel.state.beforeSave = async () => {
      expect((await s.call("DELETE", `${s.org}/projects/shop/vercel`)).status).toBe(204);
    };
    await s.put("shop", "prod", { A: "2" });
    await s.sync.run();
    expect((await s.status()).links).toEqual([]);
    expect(s.t.db.select().from(vercelVars).all()).toEqual([]);
  });

  test("another environment replaces what the first one sent", async () => {
    const s = await linked();
    await s.put("shop", "staging", { A: "staging" });
    await s.link("shop", s.shop.id, { production: "staging" });
    await s.sync.run();
    expect(envOf(s.shop)).toEqual({ "production:A": "staging" });
  });

  test("keeps the values it could send when Vercel refuses one, and says which", async () => {
    const s = await linked();
    s.vercel.state.refuse.add("BAD");
    await s.put("shop", "prod", { BAD: "secret-value-9", GOOD: "1" });
    await s.sync.run();
    expect(envOf(s.shop)["production:GOOD"]).toBe("1");
    expect(await s.target()).toMatchObject({ status: "failed", error: "Vercel refused BAD (ENV_REFUSED)." });
    expect(s.logs.join()).not.toContain("secret-value-9");
    s.vercel.state.refuse.clear();
    await s.sync.run();
    expect((await s.target())?.status).toBe("failed");
    s.skipWait();
    await s.sync.run();
    expect(envOf(s.shop)["production:BAD"]).toBe("secret-value-9");
    expect(await s.target()).toMatchObject({ status: "ok", error: null });
  });

  test("leaves what Vercel keeps, and sends it once that is deleted there", async () => {
    const s = await setup();
    await s.connect();
    const shop = s.vercel.addProject("shop", [
      { key: "A", value: "theirs" },
      { key: "B", value: "theirs" },
    ]);
    await s.makeProject("shop", { A: "1", B: "2" });
    await s.link("shop", shop.id);
    await s.sync.run();
    const target = async () => (await s.status()).links[0]?.targets[0];
    // Vercel took none, which it answers with a 400.
    expect(envOf(shop)).toEqual({ "production:A": "theirs", "production:B": "theirs" });
    expect(await target()).toMatchObject({ status: "ok", error: null, skipped: [{ key: "A" }, { key: "B" }] });

    // Not again at once, but after a while.
    const calls = s.vercel.calls.length;
    await s.sync.run();
    expect(s.vercel.calls.length).toBe(calls);
    shop.env.splice(0, 1);
    s.skipWait();
    await s.sync.run();
    expect(envOf(shop)).toEqual({ "production:A": "1", "production:B": "theirs" });
    expect(await target()).toMatchObject({ skipped: [{ key: "B" }] });

    // Vercel says so when one is deleted.
    shop.env.splice(0, shop.env.length, ...shop.env.filter((e) => e.key !== "B"));
    await s.hook("project.env-variable.deleted", { team: { id: "team_1" }, projectId: shop.id, envVarId: "env_1" });
    for (let i = 0; i < 100 && (await target())?.skipped.length; i++) await Bun.sleep(20);
    expect(envOf(shop)).toEqual({ "production:A": "1", "production:B": "2" });
    expect(await target()).toMatchObject({ status: "ok", skipped: [] });
    expect(s.mail.alerts.filter((a) => a.kind === "vercel_sync_failed")).toEqual([]);
  });

  test("offers a redeploy when the live site is older than the values", async () => {
    const s = await linked({ A: "1" });
    const url = `${s.org}/projects/shop/vercel`;
    const check = async () => (await s.call("GET", `${url}/deployment`)).body.state;
    const redeploys = () => s.vercel.calls.filter((c) => c === "POST /v13/deployments").length;
    expect((await s.target())?.undeployedSince).toBeString();
    expect(await check()).toBe("none");
    expect((await s.call("POST", `${url}/redeploy`)).status).toBe(409);

    s.vercel.deploy(s.shop, "READY", Date.now() - 60_000);
    expect(await check()).toBe("stale");
    // Without the permission it says what to do.
    s.vercel.state.mayDeploy = false;
    expect(await check()).toBe("stale");
    const refused = await s.call("POST", `${url}/redeploy`);
    expect(refused).toMatchObject({ status: 409, body: { error: { message: expect.stringContaining("permission") } } });
    s.vercel.state.mayDeploy = true;

    // One build, however often it is asked for.
    const before = redeploys();
    expect((await s.call("POST", `${url}/redeploy`)).body.state).toBe("building");
    expect((await s.call("POST", `${url}/redeploy`)).body.state).toBe("building");
    expect(redeploys()).toBe(before + 1);
    expect(await check()).toBe("building");
    s.vercel.finish(s.shop, "ERROR");
    expect(await check()).toBe("failed");
    expect((await s.call("POST", `${url}/redeploy`)).body.state).toBe("building");
    s.vercel.finish(s.shop);
    expect(await check()).toBe("live");
    expect((await s.target())?.undeployedSince).toBeNull();
    expect((await s.audit()).filter((e) => e.action === "vercel.redeploy")).toHaveLength(2);

    // Known to be live, so Vercel is not asked again.
    const calls = s.vercel.calls.length;
    expect(await check()).toBe("live");
    expect(s.vercel.calls.length).toBe(calls);

    // The same values once more change nothing. A new one does.
    await s.call("POST", `${s.org}/vercel/sync`);
    await s.sync.run();
    expect((await s.target())?.undeployedSince).toBeNull();
    await s.put("shop", "prod", { A: "2" });
    await s.sync.run();
    expect(await check()).toBe("stale");
  });

  test("sends what is missing before it redeploys", async () => {
    const s = await setup();
    await s.connect();
    const shop = s.vercel.addProject("shop", [{ key: "DATABASE_URL", value: "theirs" }]);
    s.vercel.deploy(shop, "READY", Date.now() - 60_000);
    await s.makeProject("shop", { DATABASE_URL: "ours", NEW: "1" });
    await s.link("shop", shop.id);
    await s.sync.run();
    // Deleted in Vercel, and hush has not noticed yet.
    shop.env.splice(0, shop.env.length, ...shop.env.filter((e) => e.key !== "DATABASE_URL"));
    expect((await s.call("POST", `${s.org}/projects/shop/vercel/redeploy`)).body.state).toBe("building");
    s.vercel.finish(shop);
    expect(shop.live?.built).toEqual({ DATABASE_URL: "ours", NEW: "1" });

    s.vercel.state.down = 500;
    await s.put("shop", "prod", { NEW: "2" });
    const builds = shop.deployments.length;
    expect((await s.call("POST", `${s.org}/projects/shop/vercel/redeploy`)).status).toBe(409);
    expect(shop.deployments.length).toBe(builds);
  });

  test("waits longer after each failure and emails once", async () => {
    const s = await linked();
    s.vercel.state.down = 500;
    await s.put("shop", "prod", { A: "2" });
    const waits: number[] = [];
    for (let i = 0; i < 6; i++) {
      s.skipWait();
      await s.sync.run();
      const row = s.t.db.select().from(vercelTargets).get();
      waits.push(Math.round(((row?.nextAttemptAt?.getTime() ?? 0) - Date.now()) / 60_000));
    }
    expect(waits).toEqual([1, 5, 15, 60, 360, 360]);
    expect(await s.target()).toMatchObject({ status: "failed", error: "Vercel didn't answer." });
    expect(s.mail.alerts.filter((a) => a.kind === "vercel_sync_failed")).toHaveLength(1);
    // A new change is tried at once.
    s.vercel.state.down = 0;
    await s.put("shop", "prod", { B: "3" });
    for (let i = 0; i < 100 && (await s.target())?.status !== "ok"; i++) await Bun.sleep(20);
    expect(envOf(s.shop)).toEqual({ "production:A": "2", "production:B": "3" });
  });

  test("asks for a new token when Vercel ends the old one", async () => {
    const s = await linked();
    s.vercel.expireTokens();
    await s.put("shop", "prod", { A: "2" });
    await s.sync.run();
    expect(envOf(s.shop)["production:A"]).toBe("2");
  });

  test("stops when the integration is gone, even without a webhook", async () => {
    const s = await linked();
    s.vercel.uninstall(s.installationId);
    s.vercel.expireTokens();
    await s.put("shop", "prod", { A: "2" });
    await s.sync.run();
    expect((await s.status()).connection?.broken).toBe(true);
    expect((await s.call("GET", `${s.org}/vercel/projects`)).status).toBe(409);
    const before = s.vercel.calls.length;
    s.skipWait();
    await s.sync.run();
    expect(s.vercel.calls.length).toBe(before);
  });

  test("a deleted environment leaves its variables in Vercel", async () => {
    const s = await linked();
    expect((await s.call("DELETE", `${s.org}/projects/shop/envs/prod?force=true`)).status).toBe(204);
    await s.sync.run();
    expect(envOf(s.shop)).toEqual({ "production:A": "1", "production:B": "2" });
    expect((await s.status()).links[0]?.targets).toEqual([]);
  });

  test("handles many projects, each once at a time", async () => {
    const s = await setup();
    await s.connect();
    const all = Array.from({ length: 9 }, (_, i) => s.vercel.addProject(`p-${i}`));
    await s.call("POST", `${s.org}/vercel/import`, { projects: all.map((p) => p.id) });
    for (const p of all) await s.put(p.name, "prod", { NAME: p.name });
    await s.sync.run();
    expect(all.map((p) => envOf(p)["production:NAME"])).toEqual(all.map((p) => p.name));
  });

  test("never writes a value to the log, the audit log or its own tables", async () => {
    const s = await linked({ A: "very-secret-value" });
    const rows = [
      s.t.db.select().from(vercelTargets).all(),
      s.t.db.select().from(vercelVars).all(),
      s.t.db.select().from(environments).where(eq(environments.slug, "prod")).all(),
      await s.audit(),
      s.logs,
    ];
    expect(JSON.stringify(rows)).not.toContain("very-secret-value");
    expect(s.logs.join()).not.toContain(VERCEL.clientSecret);
  });
});

test("the client reads every page and refuses part of a variable list", async () => {
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname.endsWith("access_token")) return Response.json({ access_token: "t", expires_in: 3600 });
      if (url.pathname.endsWith("/env")) return Response.json({ envs: [], pagination: { next: 1 } });
      const page = Number(url.searchParams.get("until") ?? 10);
      return Response.json({
        projects: [{ id: `p${page}`, name: `n${page}` }],
        pagination: { next: page > 8 ? page - 1 : null },
      });
    },
  });
  const url = `http://127.0.0.1:${server.port}`;
  const client = createVercelClient({ ...VERCEL, apiUrl: url });
  const to = { installationId: "icfg_1", teamId: null };
  expect(await client.projects(to)).toEqual({
    projects: [10, 9, 8].map((n) => ({ id: `p${n}`, name: `n${n}` })),
    partial: false,
  });
  expect(client.listEnv(to, "p1", "production")).rejects.toThrow("partial_list");
  await server.stop(true);
});

test("is off without a configuration, and needs all three settings", async () => {
  const t = makeTestApp();
  expect((await t.app.request("/vercel/webhook", { method: "POST", body: "{}" })).status).toBe(404);
  expect(((await (await t.app.request("/auth-config")).json()) as Json).vercel).toBe(false);
  const env = {
    HUSH_MASTER_KEYS: `k1:${Buffer.alloc(32, 7).toString("base64")}`,
    HUSH_PROXY_SECRET: "p",
    BETTER_AUTH_SECRET: "b",
    VERCEL_INTEGRATION_SLUG: "hush",
    VERCEL_CLIENT_ID: "oac_1",
  };
  expect(() => loadConfig(env)).toThrow("VERCEL_CLIENT_SECRET");
  expect(loadConfig({ ...env, VERCEL_CLIENT_SECRET: "s" }).vercel).toMatchObject({ slug: "hush", clientSecret: "s" });
});
