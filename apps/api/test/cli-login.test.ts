import { describe, expect, test } from "bun:test";
import {
  type AuditListResponse,
  type CliLoginGrant,
  type CliLoginPoll,
  type CliLoginStarted,
  cliLoginContext,
  createSealOpener,
} from "@hush/shared";
import { createCliLogins, deviceName } from "../src/services/cli-logins";
import { browser, fakeMailer, makeTestApp, randomIp, seedUser, TEST_PASSWORD, type TestApp } from "./helpers";

async function computer(t: TestApp, device = "ayush-mbp") {
  const box = await createSealOpener("login");
  const post = async (path: string, body: object) => {
    const res = await t.app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": randomIp() },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as unknown };
  };
  const { status, body } = await post("/cli-login", { publicKey: box.publicKey, device });
  expect(status).toBe(201);
  const started = body as CliLoginStarted;
  const poll = async (secret = started.secret) =>
    (await post(`/cli-login/${started.id}/poll`, { secret })).body as CliLoginPoll;
  return {
    ...started,
    poll,
    async grant() {
      const answer = await poll();
      if (answer.status !== "approved") throw new Error(answer.status);
      return JSON.parse(await box.open(answer.sealed, cliLoginContext(started.id))) as CliLoginGrant;
    },
  };
}

async function setup() {
  const mail = fakeMailer();
  // Signing up without a mailer skips the emailed code.
  const { db, config } = makeTestApp({ config: { signupMode: "open" } });
  const plain = makeTestApp({ db, config });
  const me = await seedUser(plain, "me@x.dev");
  const other = await seedUser(plain, "other@x.dev");
  const t = makeTestApp({ db, config, mailer: mail.mailer });
  const b = browser(t, me.cookie);
  const approve = (id: string, body: object = { scope: "write", password: TEST_PASSWORD }, org = me.orgSlug) =>
    b.post(`/v1/orgs/${org}/cli-logins/${id}/approve`, body as Record<string, unknown>);
  const as = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
  return { t, me, other, b, approve, as, mail };
}

describe("signing a computer in through the browser", () => {
  test("shows the same code on both sides, and only that computer can open the token", async () => {
    const { t, me, b, approve, as, mail } = await setup();
    const pc = await computer(t);
    expect(pc.url).toBe(`http://localhost:3000/connect?request=${pc.id}`);
    expect(await pc.poll()).toEqual({ status: "pending" });

    const seen = await b.get(`/v1/cli-logins/${pc.id}`);
    expect(seen.body).toMatchObject({ code: pc.code, device: "ayush-mbp", status: "pending" });
    expect(JSON.stringify(seen.body)).not.toContain(pc.secret);

    expect((await approve(pc.id)).status).toBe(204);
    const answer = await pc.poll();
    expect(JSON.stringify(answer)).not.toContain("hush_");
    const grant = await pc.grant();
    expect(grant).toMatchObject({ orgSlug: me.orgSlug, email: "me@x.dev" });
    const project = { method: "POST", headers: as(grant.token), body: JSON.stringify({ slug: "app", name: "App" }) };
    expect((await t.app.request(`/v1/orgs/${me.orgSlug}/projects`, project)).status).toBe(201);

    expect(mail.alerts.map((a) => a.kind)).toContain("token_created");
    const { events } = (await b.get(`/v1/orgs/${me.orgSlug}/audit?group=tokens`)).body as unknown as AuditListResponse;
    expect(events[0]).toMatchObject({ action: "token.create", metadata: { name: "ayush-mbp", login: true } });
    expect(JSON.stringify(events)).not.toContain(grant.token);
  });

  test("needs proof of identity, and a wrong password leaves the request open", async () => {
    const { t, approve } = await setup();
    const pc = await computer(t);
    expect((await approve(pc.id, { scope: "write" })).status).toBe(400);
    expect((await approve(pc.id, { scope: "write", password: "wrong-password-1" })).status).toBe(403);
    expect(await pc.poll()).toEqual({ status: "pending" });
    expect((await approve(pc.id)).status).toBe(204);
  });

  test("works once, also when two tabs approve at the same moment", async () => {
    const { t, b, me, approve } = await setup();
    const pc = await computer(t);
    const both = await Promise.all([approve(pc.id), approve(pc.id)]);
    expect(both.map((r) => r.status).sort()).toEqual([204, 409]);
    expect((await approve(pc.id)).status).toBe(409);
    expect((await b.post(`/v1/cli-logins/${pc.id}/deny`)).status).toBe(409);
    const { tokens } = (await b.get(`/v1/orgs/${me.orgSlug}/tokens`)).body as { tokens: { name: string }[] };
    expect(tokens.filter((x) => x.name === "ayush-mbp")).toHaveLength(1);
  });

  test("refusing it ends it", async () => {
    const { t, b, approve } = await setup();
    const pc = await computer(t);
    expect((await b.post(`/v1/cli-logins/${pc.id}/deny`)).status).toBe(204);
    expect(await pc.poll()).toEqual({ status: "denied" });
    expect((await approve(pc.id)).status).toBe(409);
  });

  test("knowing the code, the id or the wrong secret gets nobody anything", async () => {
    const { t, b, approve } = await setup();
    const pc = await computer(t);
    // The code is not a way to find a request.
    expect((await b.get(`/v1/cli-logins/${pc.code}`)).status).toBe(404);
    await approve(pc.id);
    expect(await pc.poll("nope")).toEqual({ status: "expired" });
    expect((await t.app.request(`/v1/cli-logins/${pc.id}`)).status).toBe(401);
  });

  test("a token cannot approve, and nobody can approve into an org they are not in", async () => {
    const { t, me, other, as, approve } = await setup();
    const pc = await computer(t);
    const byToken = await t.app.request(`/v1/orgs/${me.orgSlug}/cli-logins/${pc.id}/approve`, {
      method: "POST",
      headers: as(me.token),
      body: JSON.stringify({ scope: "write", password: TEST_PASSWORD }),
    });
    expect(byToken.status).toBe(403);
    expect((await approve(pc.id, undefined, other.orgSlug)).status).toBe(404);
    expect(await pc.poll()).toEqual({ status: "pending" });
  });

  test("the token it gets cannot make another one, but can sign itself out", async () => {
    const { t, me, as, approve } = await setup();
    const pc = await computer(t);
    await approve(pc.id);
    const { token, tokenId } = await pc.grant();
    const tokens = `/v1/orgs/${me.orgSlug}/tokens`;
    const more = await t.app.request(tokens, {
      method: "POST",
      headers: as(token),
      body: JSON.stringify({ name: "more", scope: "read" }),
    });
    expect(more.status).toBe(403);
    expect(await more.text()).toContain("in the dashboard");
    expect((await t.app.request(`${tokens}/${tokenId}`, { method: "DELETE", headers: as(token) })).status).toBe(204);
    expect((await t.app.request("/v1/me", { headers: as(token) })).status).toBe(401);
  });

  test("read only means read only", async () => {
    const { t, me, as, approve } = await setup();
    const pc = await computer(t);
    await approve(pc.id, { scope: "read", password: TEST_PASSWORD });
    const project = { method: "POST", headers: as((await pc.grant()).token), body: '{"slug":"a","name":"A"}' };
    expect((await t.app.request(`/v1/orgs/${me.orgSlug}/projects`, project)).status).toBe(403);
  });

  test("bad keys are refused and one address cannot keep asking", async () => {
    const { t } = await setup();
    const { publicKey } = await createSealOpener("login");
    const start = async (key: string) =>
      (await t.app.request("/cli-login", { method: "POST", body: JSON.stringify({ publicKey: key, device: "x" }) }))
        .status;
    expect(await start("short")).toBe(400);
    // The right length, but not a point on the curve.
    expect(await start("A".repeat(87))).toBe(400);
    const seen: number[] = [];
    for (let i = 0; i < 20; i++) seen.push(await start(publicKey));
    expect(seen.at(0)).toBe(201);
    expect(seen.at(-1)).toBe(429);
  });

  test("is gone after ten minutes", async () => {
    let at = 0;
    const logins = createCliLogins(() => at);
    const { publicKey } = await createSealOpener("login");
    const l = await logins.start({ publicKey, device: "x", ip: null });
    at += 10 * 60_000 - 1;
    expect(logins.poll(l?.id ?? "", l?.secret ?? "")).toEqual({ status: "pending" });
    at += 1;
    expect(logins.poll(l?.id ?? "", l?.secret ?? "")).toEqual({ status: "expired" });
    expect(() => logins.get(l?.id ?? "")).toThrow();
  });

  test("a computer's name for itself is only ever plain text", () => {
    expect(deviceName("Ayush's Mac (work)")).toBe("Ayush's Mac (work)");
    expect(deviceName("a\u001b[31m<b>\n\u202e")).toBe("a31mb");
    expect(deviceName("\n\t")).toBe("Unnamed computer");
    expect(deviceName("x".repeat(200))).toHaveLength(60);
  });
});
