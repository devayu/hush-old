import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import type {
  MatrixResponse,
  ProjectDetailResponse,
  ProjectsListResponse,
  SecretsListResponse,
  SecretVersionsResponse,
} from "@quickie/shared";
import { eq } from "drizzle-orm";
import { disableUser } from "../src/admin";
import { createApiToken } from "../src/auth/api-token";
import * as envelope from "../src/crypto/envelope";
import { apiTokens, auditLog, orgMembers, projects } from "../src/db/schema";
import { makeTestApp, proxyHeaders, seedUser } from "./helpers";

describe("projects list stats, matrix, union missing rule, sorting & actor snapshots (M2)", () => {
  const t = makeTestApp({ config: { signupMode: "open" } });
  let server: ReturnType<typeof Bun.serve>;
  let baseUrl = "";
  let alice: Awaited<ReturnType<typeof seedUser>>;
  let bob: Awaited<ReturnType<typeof seedUser>>;

  beforeAll(async () => {
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: t.app.fetch });
    baseUrl = `http://127.0.0.1:${server.port}`;
    alice = await seedUser(t, "alice@stats.dev");
    bob = await seedUser(t, "bob@stats.dev");
    // Add bob as an admin member of alice's org so we can read after alice is disabled.
    t.db
      .insert(orgMembers)
      .values({ orgId: alice.orgId, userId: bob.userId, role: "admin", createdAt: new Date() })
      .run();
  });

  afterAll(() => {
    server.stop(true);
  });

  function api(path: string, init: RequestInit = {}, token = alice.token) {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    if (init.body !== undefined && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    return fetch(`${baseUrl}${path}`, { ...init, headers });
  }

  test("union missing fixture dev={A,B,C}, staging={A,B,D}, prod={A}; matrix, E/secrets.missing, and zero plaintext leaks or decryption", async () => {
    const pRes = await api(`/v1/orgs/${alice.orgSlug}/projects`, {
      method: "POST",
      body: JSON.stringify({ slug: "union-app", name: "Union App" }),
    });
    expect(pRes.status).toBe(201);
    const proj = (await pRes.json()) as ProjectDetailResponse;

    const fixtureValues = [
      "SUPER_SECRET_DEV_A_101",
      "SUPER_SECRET_DEV_B_102",
      "SUPER_SECRET_DEV_C_103",
      "SUPER_SECRET_STG_A_201",
      "SUPER_SECRET_STG_B_202",
      "SUPER_SECRET_STG_D_204",
      "SUPER_SECRET_PRD_A_301",
    ];

    await api(`/v1/orgs/${alice.orgSlug}/projects/union-app/envs/dev/secrets/batch`, {
      method: "POST",
      body: JSON.stringify({
        upsert: { A: fixtureValues[0], B: fixtureValues[1], C: fixtureValues[2] },
      }),
    });
    await api(`/v1/orgs/${alice.orgSlug}/projects/union-app/envs/staging/secrets/batch`, {
      method: "POST",
      body: JSON.stringify({
        upsert: { A: fixtureValues[3], B: fixtureValues[4], D: fixtureValues[5] },
      }),
    });
    await api(`/v1/orgs/${alice.orgSlug}/projects/union-app/envs/prod/secrets/A`, {
      method: "PUT",
      body: JSON.stringify({ value: fixtureValues[6] }),
    });

    // Spy on openSecret to guarantee list, matrix, and projects NEVER decrypt.
    const spy = spyOn(envelope, "openSecret");
    try {
      // 1. Projects list stats (Q1/Q2)
      const listRes = await api(`/v1/orgs/${alice.orgSlug}/projects`);
      expect(listRes.status).toBe(200);
      const listText = await listRes.text();
      const listBody = JSON.parse(listText) as ProjectsListResponse;
      const item = listBody.projects.find((p) => p.slug === "union-app");
      expect(item).toBeDefined();
      expect(item?.secretCount).toBe(4);
      expect(item?.envCount).toBe(3);
      expect(item?.missingCount).toBe(5);
      expect(item?.envs).toEqual([
        { slug: "dev", name: "Development", position: 0, secretCount: 3, missingCount: 1 },
        { slug: "staging", name: "Staging", position: 1, secretCount: 3, missingCount: 1 },
        { slug: "prod", name: "Production", position: 2, secretCount: 1, missingCount: 3 },
      ]);

      // 2. Project matrix
      const matRes = await api(`/v1/orgs/${alice.orgSlug}/projects/union-app/matrix`);
      expect(matRes.status).toBe(200);
      const matText = await matRes.text();
      const mat = JSON.parse(matText) as MatrixResponse;
      expect(mat.environments.map((e) => e.slug)).toEqual(["dev", "staging", "prod"]);
      expect(mat.keys.map((k) => k.key)).toEqual(["A", "B", "C", "D"]);

      const byKey = new Map(mat.keys.map((k) => [k.key, k]));
      expect(byKey.get("A")?.missingIn).toEqual([]);
      expect(byKey.get("B")?.missingIn).toEqual(["prod"]);
      expect(byKey.get("C")?.missingIn).toEqual(["staging", "prod"]);
      expect(byKey.get("D")?.missingIn).toEqual(["dev", "prod"]);

      expect(byKey.get("A")?.cells.dev).toMatchObject({
        version: 1,
        updatedBy: { type: "token", id: alice.tokenId, name: "test" },
      });
      expect(typeof byKey.get("A")?.cells.dev?.updatedAt).toBe("string");
      expect(byKey.get("C")?.cells.staging).toBeNull();
      expect(byKey.get("D")?.cells.dev).toBeNull();

      expect(mat.missingByEnv).toEqual({
        dev: ["D"],
        staging: ["C"],
        prod: ["B", "C", "D"],
      });

      // 3. E/secrets.missing for staging = ["C"]
      const stgRes = await api(`/v1/orgs/${alice.orgSlug}/projects/union-app/envs/staging/secrets`);
      expect(stgRes.status).toBe(200);
      const stgText = await stgRes.text();
      const stg = JSON.parse(stgText) as SecretsListResponse;
      expect(stg.missing).toEqual(["C"]);
      expect(stg.secrets.map((s) => s.key)).toEqual(["A", "B", "D"]);
      expect(stg.revision).toBe(1);

      // 4. Restricted token project list only includes its project
      const restrictedTok = createApiToken(t.db, {
        orgId: alice.orgId,
        userId: alice.userId,
        name: "only-union",
        scope: "read",
        projectId: proj.project.id,
      }).token;
      await api(`/v1/orgs/${alice.orgSlug}/projects`, {
        method: "POST",
        body: JSON.stringify({ slug: "other-proj", name: "Other" }),
      });
      const restrictedList = (await (
        await api(`/v1/orgs/${alice.orgSlug}/projects`, {}, restrictedTok)
      ).json()) as ProjectsListResponse;
      expect(restrictedList.projects.map((p) => p.slug)).toEqual(["union-app"]);

      // 5. Zero decryption calls and zero fixture secret values in any list/matrix/projects response
      expect(spy).toHaveBeenCalledTimes(0);
      const allResponses = `${listText}\n${matText}\n${stgText}`;
      for (const val of fixtureValues) {
        expect(allResponses).not.toContain(val);
      }
    } finally {
      spy.mockRestore();
    }
  });

  test("each of create, update, delete, batch, restore, copy bumps secrets_updated_at and re-sorts; rename does not", async () => {
    const tSort = makeTestApp({ config: { signupMode: "open" } });
    const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: tSort.app.fetch });
    const url = `http://127.0.0.1:${srv.port}`;
    try {
      const u = await seedUser(tSort, "sort@stats.dev");
      const req = (path: string, init: RequestInit = {}) =>
        fetch(`${url}${path}`, {
          ...init,
          headers: {
            authorization: `Bearer ${u.token}`,
            "content-type": "application/json",
            ...(init.headers as Record<string, string> | undefined),
          },
        });

      const pA = (await (
        await req(`/v1/orgs/${u.orgSlug}/projects`, {
          method: "POST",
          body: JSON.stringify({ slug: "proj-a", name: "Project A" }),
        })
      ).json()) as ProjectDetailResponse;
      const pB = (await (
        await req(`/v1/orgs/${u.orgSlug}/projects`, {
          method: "POST",
          body: JSON.stringify({ slug: "proj-b", name: "Project B" }),
        })
      ).json()) as ProjectDetailResponse;

      // Seed deterministic distinct timestamps so proj-b starts ahead of proj-a.
      const baseTime = Date.now() - 60_000;
      tSort.db
        .update(projects)
        .set({ secretsUpdatedAt: new Date(baseTime) })
        .where(eq(projects.id, pA.project.id))
        .run();
      tSort.db
        .update(projects)
        .set({ secretsUpdatedAt: new Date(baseTime + 10_000) })
        .where(eq(projects.id, pB.project.id))
        .run();

      const getOrder = async () => {
        const list = (await (await req(`/v1/orgs/${u.orgSlug}/projects`)).json()) as ProjectsListResponse;
        return list.projects.map((p) => ({ slug: p.slug, updatedAt: p.updatedAt }));
      };

      const resetATrailing = () => {
        const now = Date.now();
        tSort.db
          .update(projects)
          .set({ secretsUpdatedAt: new Date(now - 20_000) })
          .where(eq(projects.id, pA.project.id))
          .run();
        tSort.db
          .update(projects)
          .set({ secretsUpdatedAt: new Date(now - 5_000) })
          .where(eq(projects.id, pB.project.id))
          .run();
      };

      // Rename trailing proj-a -> MUST NOT bump secrets_updated_at or change order
      resetATrailing();
      const beforeRename = await getOrder();
      expect(beforeRename.map((x) => x.slug)).toEqual(["proj-b", "proj-a"]);
      const renameRes = await req(`/v1/orgs/${u.orgSlug}/projects/proj-a`, {
        method: "PATCH",
        body: JSON.stringify({ name: "Project A Renamed" }),
      });
      expect(renameRes.status).toBe(200);
      const afterRename = await getOrder();
      expect(afterRename.map((x) => x.slug)).toEqual(["proj-b", "proj-a"]);
      expect(afterRename[1]?.updatedAt).toBe(beforeRename[1]?.updatedAt);

      // 1. create -> bumps secrets_updated_at & moves proj-a to top
      resetATrailing();
      expect(
        (
          await req(`/v1/orgs/${u.orgSlug}/projects/proj-a/envs/dev/secrets/K1`, {
            method: "PUT",
            body: JSON.stringify({ value: "v1" }),
          })
        ).status,
      ).toBe(201);
      expect((await getOrder()).map((x) => x.slug)).toEqual(["proj-a", "proj-b"]);

      // 2. update -> bumps & moves proj-a to top
      resetATrailing();
      expect(
        (
          await req(`/v1/orgs/${u.orgSlug}/projects/proj-a/envs/dev/secrets/K1`, {
            method: "PUT",
            body: JSON.stringify({ value: "v2" }),
          })
        ).status,
      ).toBe(200);
      expect((await getOrder()).map((x) => x.slug)).toEqual(["proj-a", "proj-b"]);

      // 3. delete -> bumps & moves proj-a to top
      resetATrailing();
      expect(
        (await req(`/v1/orgs/${u.orgSlug}/projects/proj-a/envs/dev/secrets/K1`, { method: "DELETE" })).status,
      ).toBe(204);
      expect((await getOrder()).map((x) => x.slug)).toEqual(["proj-a", "proj-b"]);

      // 4. restore -> bumps & moves proj-a to top
      resetATrailing();
      expect(
        (
          await req(`/v1/orgs/${u.orgSlug}/projects/proj-a/envs/dev/secrets/K1/restore`, {
            method: "POST",
            body: JSON.stringify({ version: 1 }),
          })
        ).status,
      ).toBe(200);
      expect((await getOrder()).map((x) => x.slug)).toEqual(["proj-a", "proj-b"]);

      // 5. batch -> bumps & moves proj-a to top
      resetATrailing();
      expect(
        (
          await req(`/v1/orgs/${u.orgSlug}/projects/proj-a/envs/dev/secrets/batch`, {
            method: "POST",
            body: JSON.stringify({ upsert: { K2: "b" } }),
          })
        ).status,
      ).toBe(200);
      expect((await getOrder()).map((x) => x.slug)).toEqual(["proj-a", "proj-b"]);

      // 6. copy -> bumps target proj-b & moves proj-b to top
      const now = Date.now();
      tSort.db
        .update(projects)
        .set({ secretsUpdatedAt: new Date(now - 5_000) })
        .where(eq(projects.id, pA.project.id))
        .run();
      tSort.db
        .update(projects)
        .set({ secretsUpdatedAt: new Date(now - 20_000) })
        .where(eq(projects.id, pB.project.id))
        .run();
      expect((await getOrder()).map((x) => x.slug)).toEqual(["proj-a", "proj-b"]);
      expect(
        (
          await req(`/v1/orgs/${u.orgSlug}/projects/proj-b/envs/dev/secrets/copy`, {
            method: "POST",
            body: JSON.stringify({ fromProject: "proj-a", fromEnv: "dev", overwrite: false }),
          })
        ).status,
      ).toBe(200);
      expect((await getOrder()).map((x) => x.slug)).toEqual(["proj-b", "proj-a"]);
    } finally {
      srv.stop(true);
    }
  });

  test("updatedBy = {type,id,name} and audit actor snapshots still render after token is revoked and user disabled", async () => {
    await api(`/v1/orgs/${alice.orgSlug}/projects`, {
      method: "POST",
      body: JSON.stringify({ slug: "snap-proj", name: "Snap" }),
    });

    const writerTok = createApiToken(t.db, {
      orgId: alice.orgId,
      userId: alice.userId,
      name: "deploy-bot",
      scope: "write",
    });

    // Secret 1 written via API token (v1 then v2 so secret_versions also has a snapshot)
    const rTok1 = await api(
      `/v1/orgs/${alice.orgSlug}/projects/snap-proj/envs/dev/secrets/FROM_TOKEN`,
      { method: "PUT", body: JSON.stringify({ value: "t1" }) },
      writerTok.token,
    );
    expect(rTok1.status).toBe(201);
    const rTok2 = await api(
      `/v1/orgs/${alice.orgSlug}/projects/snap-proj/envs/dev/secrets/FROM_TOKEN`,
      { method: "PUT", body: JSON.stringify({ value: "t2" }) },
      writerTok.token,
    );
    expect(rTok2.status).toBe(200);

    // Secret 2 written via Alice's web session
    const rSess = await fetch(`${baseUrl}/v1/orgs/${alice.orgSlug}/projects/snap-proj/envs/dev/secrets/FROM_SESSION`, {
      method: "PUT",
      headers: proxyHeaders({ cookie: alice.cookie }),
      body: JSON.stringify({ value: "s1" }),
    });
    expect(rSess.status).toBe(201);

    // Revoke the token and disable Alice completely
    t.db.update(apiTokens).set({ revokedAt: new Date() }).where(eq(apiTokens.id, writerTok.id)).run();
    disableUser(t.db, "alice@stats.dev");

    // Bob (admin member of alice's org, using session) reads list, matrix, and versions
    const listRes = await fetch(`${baseUrl}/v1/orgs/${alice.orgSlug}/projects/snap-proj/envs/dev/secrets`, {
      headers: proxyHeaders({ cookie: bob.cookie }),
    });
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as SecretsListResponse;
    expect(list.secrets).toEqual([
      expect.objectContaining({
        key: "FROM_SESSION",
        version: 1,
        updatedBy: { type: "user", id: alice.userId, name: "alice@stats.dev" },
      }),
      expect.objectContaining({
        key: "FROM_TOKEN",
        version: 2,
        updatedBy: { type: "token", id: writerTok.id, name: "deploy-bot" },
      }),
    ]);

    const matRes = await fetch(`${baseUrl}/v1/orgs/${alice.orgSlug}/projects/snap-proj/matrix`, {
      headers: proxyHeaders({ cookie: bob.cookie }),
    });
    expect(matRes.status).toBe(200);
    const mat = (await matRes.json()) as MatrixResponse;
    const tokRow = mat.keys.find((k) => k.key === "FROM_TOKEN");
    expect(tokRow?.cells.dev?.updatedBy).toEqual({ type: "token", id: writerTok.id, name: "deploy-bot" });

    const verRes = await fetch(
      `${baseUrl}/v1/orgs/${alice.orgSlug}/projects/snap-proj/envs/dev/secrets/FROM_TOKEN/versions`,
      { headers: proxyHeaders({ cookie: bob.cookie }) },
    );
    expect(verRes.status).toBe(200);
    const vers = (await verRes.json()) as SecretVersionsResponse;
    expect(vers.versions[0]?.createdBy).toEqual({ type: "token", id: writerTok.id, name: "deploy-bot" });

    // Audit rows also retain actorName and actorTokenPrefix
    const tokAudit = t.db.select().from(auditLog).where(eq(auditLog.actorId, writerTok.id)).all();
    expect(tokAudit.length).toBeGreaterThanOrEqual(2);
    expect(tokAudit[0]?.actorName).toBe("deploy-bot");
    expect(tokAudit[0]?.actorTokenPrefix).toBe(`qkt_${writerTok.displayPrefix}`);
  });
});
