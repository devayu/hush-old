import { expect, test } from "bun:test";
import {
  type AuditListResponse,
  type KeyRequestCreated,
  type KeyRequestOpened,
  type KeyRequestsResponse,
  keyRequestContext,
  sealValue,
} from "@hush/shared";
import { eq } from "drizzle-orm";
import { keyRequests, users } from "../src/db/schema";
import { eraseAccount } from "../src/services/erase";
import { browser, fakeMailer, type Json, makeTestApp, proxyHeaders, seedUser } from "./helpers";

async function setup() {
  const mail = fakeMailer();
  const lines: string[] = [];
  const note = (level: string) => (msg: string, fields?: Json) =>
    void lines.push(JSON.stringify({ level, msg, ...fields }));
  const log = { debug: note("debug"), info: note("info"), warn: note("warn"), error: note("error") };
  // Without email, an account is ready to use right away.
  const first = makeTestApp();
  const me = await seedUser(first, "anna@acme.dev");
  const t = makeTestApp({ db: first.db, config: first.config, mailer: mail.mailer, log });
  const owner = browser(t, me.cookie);
  const project = `/v1/orgs/${me.orgSlug}/projects`;
  await owner.post(project, { slug: "site", name: "Client site" });
  const env = `${project}/site/envs/dev`;

  const ask = async (...keys: string[]) => {
    const res = await owner.post(`${env}/key-requests`, { keys });
    const made = res.body as unknown as KeyRequestCreated;
    return { ...res, id: made.id, secret: made.url?.split("#")[1] ?? "", url: made.url };
  };
  /** The page behind the link: no cookie, no account. */
  const visit = async (path: string, body: Json, headers = proxyHeaders()) => {
    const res = await t.app.request(`/key-requests/${path}`, { method: "POST", headers, body: JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Json };
  };
  const open = async (secret: string) => {
    const res = await visit("open", { secret });
    return { status: res.status, link: res.body as unknown as KeyRequestOpened };
  };
  const box = (link: KeyRequestOpened, values: Record<string, string>) =>
    sealValue(JSON.stringify({ values }), link.publicKey, keyRequestContext(link.id), "save");
  const fill = async (secret: string, values: Record<string, string>) =>
    visit("fill", { secret, sealed: await box((await open(secret)).link, values) });
  const values = async () => {
    const res = await t.app.request(`${env}/export`, { headers: { authorization: `Bearer ${me.token}` } });
    return (await res.json()) as Json;
  };
  const audit = async () =>
    ((await owner.get(`/v1/orgs/${me.orgSlug}/audit?limit=100`)).body as unknown as AuditListResponse).events;
  const waiting = async () =>
    ((await owner.get(`${env}/key-requests`)).body as unknown as KeyRequestsResponse).requests;
  return { t, me, mail, lines, owner, env, ask, visit, open, box, fill, values, audit, waiting };
}

test("someone without an account sends the keys, once", async () => {
  const s = await setup();
  const made = await s.ask("STRIPE_KEY", "RESEND_KEY");
  expect(made.status).toBe(201);
  // After the #, so it is in no request for the page.
  expect(made.url).toMatch(/\/send#[\w-]{32}$/);

  const { link } = await s.open(made.secret);
  expect(link).toMatchObject({ from: "anna@acme.dev", project: "Client site", env: "dev" });
  expect(link.keys).toEqual(["STRIPE_KEY", "RESEND_KEY"]);
  expect((await s.waiting())[0]).toMatchObject({ id: made.id, openedAt: expect.any(String) });

  expect((await s.fill(made.secret, { STRIPE_KEY: "sk_from_client" })).status).toBe(204);
  expect(await s.values()).toEqual({ STRIPE_KEY: "sk_from_client" });
  expect(await s.waiting()).toEqual([]);
  expect((await s.open(made.secret)).status).toBe(404);
  const again = await s.visit("fill", { secret: made.secret, sealed: await s.box(link, { RESEND_KEY: "late" }) });
  expect(again.status).toBe(404);
  expect(await s.values()).toEqual({ STRIPE_KEY: "sk_from_client" });

  const rows = (await s.audit()).filter((e) => e.action.startsWith("keys."));
  expect(rows.map((e) => [e.action, e.actorType])).toEqual([
    ["keys.ask_fill", "anonymous"],
    ["keys.ask_open", "anonymous"],
    ["keys.ask", "user"],
  ]);
  expect(rows[0]?.metadata).toEqual({ keys: ["STRIPE_KEY"] });
  expect(s.mail.alerts).toContainEqual(expect.objectContaining({ to: "anna@acme.dev", kind: "keys_arrived" }));
  const everything = JSON.stringify([rows, s.lines, s.mail.alerts, s.t.db.select().from(keyRequests).all()]);
  expect(everything).not.toContain(made.secret);
  expect(everything).not.toContain("sk_from_client");
});

test("two people with the same link: one wins, nothing is mixed", async () => {
  const s = await setup();
  const { secret } = await s.ask("A", "B");
  const { link } = await s.open(secret);
  const send = async (v: string) => s.visit("fill", { secret, sealed: await s.box(link, { A: v, B: v }) });
  const statuses = (await Promise.all([send("one"), send("two")])).map((r) => r.status).sort();
  expect(statuses[0]).toBe(204);
  expect(statuses[1]).toBeGreaterThanOrEqual(400);
  const { A, B } = await s.values();
  expect(A).toBe(B);
});

test("a link never replaces a value and never says what is stored", async () => {
  const s = await setup();
  await s.owner.put(`${s.env}/secrets/THERE`, { value: "mine" });
  expect((await s.ask("THERE", "NEW")).status).toBe(409);

  const { secret } = await s.ask("NEW", "LATER");
  const { link } = await s.open(secret);
  // Added in the meantime by the owner.
  await s.owner.put(`${s.env}/secrets/LATER`, { value: "mine too" });
  const late = await s.visit("fill", { secret, sealed: await s.box(link, { NEW: "x", LATER: "x" }) });
  expect(late.status).toBe(409);
  expect(await s.values()).toEqual({ THERE: "mine", LATER: "mine too" });
  // The page then asks for what is left, and the link still works for that.
  expect((await s.open(secret)).link.keys).toEqual(["NEW"]);
  expect((await s.fill(secret, { NEW: "x" })).status).toBe(204);
});

test("only the keys it names, only in its own box", async () => {
  const s = await setup();
  const [one, two] = [await s.ask("A"), await s.ask("B")];
  const { link } = await s.open(one.secret);
  expect((await s.fill(one.secret, { NODE_OPTIONS: "--require=x" })).status).toBe(400);
  expect((await s.fill(one.secret, {})).status).toBe(400);
  const other = await s.visit("fill", { secret: two.secret, sealed: await s.box(link, { B: "x" }) });
  expect(other.status).toBe(400);
  expect((await s.visit("fill", { secret: one.secret, values: { A: "plain" } })).status).toBe(400);
  expect(await s.values()).toEqual({});
});

test("cancelled, too old, or made by an account that is gone: all look the same", async () => {
  const s = await setup();
  const cancelled = await s.ask("A");
  expect((await s.owner.delete(`${s.env}/key-requests/${cancelled.id}`)).status).toBe(204);
  expect((await s.owner.delete(`${s.env}/key-requests/${cancelled.id}`)).status).toBe(404);
  const old = await s.ask("B");
  s.t.db
    .update(keyRequests)
    .set({ expiresAt: new Date(Date.now() - 1) })
    .where(eq(keyRequests.id, old.id))
    .run();
  const orphan = await s.ask("C");
  s.t.db.update(users).set({ disabledAt: new Date() }).where(eq(users.id, s.me.userId)).run();
  const answers = await Promise.all(
    [cancelled.secret, old.secret, orphan.secret, "x".repeat(32)].map((secret) => s.visit("open", { secret })),
  );
  expect(answers.map((a) => a.status)).toEqual([404, 404, 404, 404]);
  const messages = answers.map((a) => (a.body.error as Json).message);
  expect(new Set(messages).size).toBe(1);

  eraseAccount(s.t.db, s.me.userId, "user");
  expect(s.t.db.select().from(keyRequests).all()).toEqual([]);
});

test("a report ends the link, tells the operator, and two reports stop new ones", async () => {
  const s = await setup();
  for (const key of ["A", "B"]) {
    const { secret } = await s.ask(key);
    expect((await s.visit("report", { secret })).status).toBe(204);
    expect((await s.open(secret)).status).toBe(404);
  }
  expect(s.lines.filter((l) => l.includes("key_request_reported"))).toHaveLength(2);
  expect((await s.audit()).filter((e) => e.action === "keys.ask_report")).toHaveLength(2);
  expect((await s.ask("C")).status).toBe(403);
  // A month later they count no more.
  s.t.db
    .update(keyRequests)
    .set({ createdAt: new Date(Date.now() - 31 * 86_400_000) })
    .run();
  expect((await s.ask("C")).status).toBe(201);
});

test("there is an end to how many links someone can make", async () => {
  const s = await setup();
  const made = [];
  for (let i = 0; i < 10; i++) made.push(await s.ask(`K${i}`));
  expect(made.every((m) => m.status === 201)).toBe(true);
  expect((await s.ask("ONE_MORE")).status).toBe(400);
  for (const m of made) await s.owner.delete(`${s.env}/key-requests/${m.id}`);
  for (let i = 0; i < 10; i++) {
    const { id, status } = await s.ask("AGAIN");
    expect(status).toBe(201);
    await s.owner.delete(`${s.env}/key-requests/${id}`);
  }
  expect((await s.ask("ONE_MORE")).status).toBe(400);
});

test("a token can't make a link, and the public part only answers our own web server", async () => {
  const s = await setup();
  const res = await s.t.app.request(`${s.env}/key-requests`, {
    method: "POST",
    headers: { authorization: `Bearer ${s.me.token}`, "content-type": "application/json" },
    body: JSON.stringify({ keys: ["A"] }),
  });
  expect(res.status).toBe(403);
  const { secret } = await s.ask("A");
  expect((await s.visit("open", { secret }, { "content-type": "application/json" })).status).toBe(404);

  const guessing = proxyHeaders();
  const statuses = [];
  for (let i = 0; i < 61; i++) statuses.push((await s.visit("open", { secret: "x".repeat(32) }, guessing)).status);
  expect(statuses.at(-1)).toBe(429);
});
