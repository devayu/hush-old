import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import type { ProjectDetailResponse } from "@hush/shared";
import { and, eq } from "drizzle-orm";
import { createApiToken } from "../src/auth/api-token";
import * as envelope from "../src/crypto/envelope";
import { apiTokens, auditLog } from "../src/db/schema";
import { makeTestApp, seedUser } from "./helpers";

describe("GET E/export (M2)", () => {
  const t = makeTestApp();
  let server: ReturnType<typeof Bun.serve>;
  let baseUrl = "";
  let owner: Awaited<ReturnType<typeof seedUser>>;
  let devEnvId = "";
  let exportUrl = "";
  let secretsUrl = "";

  beforeAll(async () => {
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: t.app.fetch });
    baseUrl = `http://127.0.0.1:${server.port}`;
    owner = await seedUser(t, "exp@x.dev");

    const pRes = await fetch(`${baseUrl}/v1/orgs/${owner.orgSlug}/projects`, {
      method: "POST",
      headers: { authorization: `Bearer ${owner.token}`, "content-type": "application/json" },
      body: JSON.stringify({ slug: "exp-proj", name: "Export Project" }),
    });
    const proj = (await pRes.json()) as ProjectDetailResponse;
    devEnvId = proj.environments.find((e) => e.slug === "dev")?.id as string;
    exportUrl = `${baseUrl}/v1/orgs/${owner.orgSlug}/projects/exp-proj/envs/dev/export`;
    secretsUrl = `${baseUrl}/v1/orgs/${owner.orgSlug}/projects/exp-proj/envs/dev/secrets`;

    await fetch(`${secretsUrl}/batch`, {
      method: "POST",
      headers: { authorization: `Bearer ${owner.token}`, "content-type": "application/json" },
      body: JSON.stringify({ upsert: { ZEBRA: "z-val", ALPHA: "a-val", MIDDLE: "m-val" } }),
    });
  });

  afterAll(() => {
    server.stop(true);
  });

  test('flat sorted map, ETag W/"<envId>:<revision>", Cache-Control private no-store, 304 skips openSecret and is audited', async () => {
    const spy = spyOn(envelope, "openSecret");
    try {
      // 200 export -> decrypts all 3 secrets, sets ETag + Cache-Control, writes 1 audit row
      const res1 = await fetch(exportUrl, { headers: { authorization: `Bearer ${owner.token}` } });
      expect(res1.status).toBe(200);
      expect(res1.headers.get("cache-control")).toBe("private, no-store");
      const expectedEtag = `W/"${devEnvId}:1"`;
      expect(res1.headers.get("etag")).toBe(expectedEtag);

      const body = (await res1.json()) as Record<string, string>;
      expect(body).toEqual({ ALPHA: "a-val", MIDDLE: "m-val", ZEBRA: "z-val" });
      expect(Object.keys(body)).toEqual(["ALPHA", "MIDDLE", "ZEBRA"]);
      expect(spy).toHaveBeenCalledTimes(3);

      const auditsAfter200 = t.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.environmentId, devEnvId), eq(auditLog.action, "secrets.export")))
        .all();
      expect(auditsAfter200).toHaveLength(1);
      expect(JSON.parse(auditsAfter200[0]?.metadata ?? "{}")).toEqual({ count: 3 });

      // Matching If-None-Match -> 304 empty body, same ETag & Cache-Control, ZERO decrypt calls, audited as unchanged
      spy.mockClear();
      const res304 = await fetch(exportUrl, {
        headers: {
          authorization: `Bearer ${owner.token}`,
          "if-none-match": expectedEtag,
        },
      });
      expect(res304.status).toBe(304);
      expect(res304.headers.get("etag")).toBe(expectedEtag);
      expect(res304.headers.get("cache-control")).toBe("private, no-store");
      expect(await res304.text()).toBe("");
      expect(spy).toHaveBeenCalledTimes(0);

      const auditsAfter304 = t.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.environmentId, devEnvId), eq(auditLog.action, "secrets.export")))
        .all();
      expect(auditsAfter304.map((r) => JSON.parse(r.metadata ?? "{}"))).toContainEqual({ unchanged: true });
      expect(auditsAfter304).toHaveLength(2);

      // Write bumps revision -> stale ETag now returns 200 with new ETag and audits
      await fetch(`${secretsUrl}/ALPHA`, {
        method: "PUT",
        headers: { authorization: `Bearer ${owner.token}`, "content-type": "application/json" },
        body: JSON.stringify({ value: "a-val-2" }),
      });

      const res2 = await fetch(exportUrl, {
        headers: {
          authorization: `Bearer ${owner.token}`,
          "if-none-match": expectedEtag,
        },
      });
      expect(res2.status).toBe(200);
      expect(res2.headers.get("etag")).toBe(`W/"${devEnvId}:2"`);
      expect((await res2.json()) as Record<string, string>).toEqual({
        ALPHA: "a-val-2",
        MIDDLE: "m-val",
        ZEBRA: "z-val",
      });
      expect(spy).toHaveBeenCalledTimes(3);

      const auditsAfter2nd200 = t.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.environmentId, devEnvId), eq(auditLog.action, "secrets.export")))
        .all();
      expect(auditsAfter2nd200).toHaveLength(3);
    } finally {
      spy.mockRestore();
    }
  });

  test("injectable openSecret dependency is never invoked on 304", async () => {
    let decryptCalls = 0;
    const t2 = makeTestApp({
      openSecret: (s, ctx, kr) => {
        decryptCalls++;
        return envelope.openSecret(s, ctx, kr);
      },
    });
    const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: t2.app.fetch });
    try {
      const u = await seedUser(t2, "inj@x.dev");
      const pRes = await fetch(`http://127.0.0.1:${srv.port}/v1/orgs/${u.orgSlug}/projects`, {
        method: "POST",
        headers: { authorization: `Bearer ${u.token}`, "content-type": "application/json" },
        body: JSON.stringify({ slug: "inj", name: "Inj" }),
      });
      const proj = (await pRes.json()) as ProjectDetailResponse;
      const envId = proj.environments.find((e) => e.slug === "dev")?.id as string;
      const url = `http://127.0.0.1:${srv.port}/v1/orgs/${u.orgSlug}/projects/inj/envs/dev`;

      await fetch(`${url}/secrets/K1`, {
        method: "PUT",
        headers: { authorization: `Bearer ${u.token}`, "content-type": "application/json" },
        body: JSON.stringify({ value: "secret-1" }),
      });

      const r200 = await fetch(`${url}/export`, { headers: { authorization: `Bearer ${u.token}` } });
      expect(r200.status).toBe(200);
      expect(decryptCalls).toBe(1);

      const r304 = await fetch(`${url}/export`, {
        headers: { authorization: `Bearer ${u.token}`, "if-none-match": `W/"${envId}:1"` },
      });
      expect(r304.status).toBe(304);
      expect(decryptCalls).toBe(1);
    } finally {
      srv.stop(true);
    }
  });

  test("revoked token with matching If-None-Match gets 401, not 304", async () => {
    const { token: tempTok, id: tempId } = createApiToken(t.db, {
      orgId: owner.orgId,
      userId: owner.userId,
      name: "temp-reader",
      scope: "read",
    });
    const ok = await fetch(exportUrl, { headers: { authorization: `Bearer ${tempTok}` } });
    expect(ok.status).toBe(200);
    const etag = ok.headers.get("etag") ?? "";

    t.db.update(apiTokens).set({ revokedAt: new Date() }).where(eq(apiTokens.id, tempId)).run();

    const afterRevoke = await fetch(exportUrl, {
      headers: { authorization: `Bearer ${tempTok}`, "if-none-match": etag },
    });
    expect(afterRevoke.status).toBe(401);
  });
});
