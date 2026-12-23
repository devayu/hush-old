import { describe, expect, test } from "bun:test";
import { generateKeyLine, parseKeyring } from "../src/crypto/keyring";
import { createDb } from "../src/db/client";
import { makeTestApp, proxyHeaders } from "./helpers";

const SHAPE = ["db", "kek", "ok", "uptimeSeconds", "version"];

describe("/healthz", () => {
  test("public, kek true with a good key, full shape", async () => {
    const { app } = makeTestApp();
    const res = await app.request("/healthz");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(SHAPE);
    expect(body).toMatchObject({ ok: true, db: true, kek: true, version: "0.0.0-test" });
    expect(typeof body.uptimeSeconds).toBe("number");
  });

  test("wrong master key -> locked mode: healthz 503 kek:false, everything else 503 kek_unavailable", async () => {
    const db = createDb(":memory:");
    await makeTestApp({ db, config: { masterKeys: parseKeyring(generateKeyLine("k1")) } }).vault.check(); // writes canary
    const { app } = makeTestApp({ db, config: { masterKeys: parseKeyring(generateKeyLine("k1")) } });

    const h = await app.request("/healthz");
    expect(h.status).toBe(503);
    const hb = (await h.json()) as Record<string, unknown>;
    expect(Object.keys(hb).sort()).toEqual(SHAPE);
    expect(hb).toMatchObject({ ok: false, db: true, kek: false });

    const me = await app.request("/v1/me", { headers: { authorization: "Bearer hush_x" } });
    expect(me.status).toBe(503);
    expect(((await me.json()) as { error: { code: string } }).error.code).toBe("kek_unavailable");

    const auth = await app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: proxyHeaders(),
      body: JSON.stringify({ email: "a@b.dev", password: "x".repeat(12) }),
    });
    expect(auth.status).toBe(503);
    expect(((await auth.json()) as { error: { code: string } }).error.code).toBe("kek_unavailable");
  });

  test("body has no key ids or counts and the same shape for 1 vs 2 keys", async () => {
    const one = makeTestApp({ config: { masterKeys: parseKeyring(generateKeyLine("k1")) } });
    const two = makeTestApp({
      config: { masterKeys: parseKeyring(`${generateKeyLine("k2")}\n${generateKeyLine("k1")}`) },
    });
    const a = (await (await one.app.request("/healthz")).json()) as Record<string, unknown>;
    const b = (await (await two.app.request("/healthz")).json()) as Record<string, unknown>;
    expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
    const strip = (o: Record<string, unknown>) => JSON.stringify({ ...o, uptimeSeconds: 0 });
    expect(strip(a)).toBe(strip(b));
    expect(strip(b)).not.toContain("k1");
    expect(strip(b)).not.toContain("k2");
  });
});
