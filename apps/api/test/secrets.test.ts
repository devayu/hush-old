import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type {
  EnvironmentCreateResponse,
  ProjectDetailResponse,
  ProjectPatchResponse,
  SecretBatchResponse,
  SecretCopyResponse,
  SecretRevealResponse,
  SecretVersionsResponse,
  SecretWriteResponse,
} from "@quickie/shared";
import { and, eq } from "drizzle-orm";
import { createApiToken } from "../src/auth/api-token";
import { auditLog, environments, secrets } from "../src/db/schema";
import { makeTestApp, seedUser } from "./helpers";

describe("projects, environments and secrets routes (M2)", () => {
  const t = makeTestApp({ config: { signupMode: "open" } });
  let server: ReturnType<typeof Bun.serve>;
  let baseUrl = "";
  let owner: Awaited<ReturnType<typeof seedUser>>;

  beforeAll(async () => {
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: t.app.fetch });
    baseUrl = `http://127.0.0.1:${server.port}`;
    owner = await seedUser(t, "owner@sec.dev");
  });

  afterAll(() => {
    server.stop(true);
  });

  function api(path: string, init: RequestInit = {}, token = owner.token) {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    if (init.body !== undefined && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    return fetch(`${baseUrl}${path}`, { ...init, headers });
  }

  test("project & environment CRUD: create with defaults, duplicate 409, rename, delete env conflict/force, soft-delete project", async () => {
    // Create project -> 201 with dev/staging/prod
    const createRes = await api(`/v1/orgs/${owner.orgSlug}/projects`, {
      method: "POST",
      body: JSON.stringify({ slug: "crud-proj", name: "CRUD Project" }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as ProjectDetailResponse;
    expect(created.project.slug).toBe("crud-proj");
    expect(created.project.name).toBe("CRUD Project");
    expect(created.environments.map((e) => [e.slug, e.position, e.revision])).toEqual([
      ["dev", 0, 0],
      ["staging", 1, 0],
      ["prod", 2, 0],
    ]);

    // Duplicate slug -> 409 conflict
    const dupRes = await api(`/v1/orgs/${owner.orgSlug}/projects`, {
      method: "POST",
      body: JSON.stringify({ slug: "crud-proj", name: "Duplicate" }),
    });
    expect(dupRes.status).toBe(409);

    // Get project
    const getRes = await api(`/v1/orgs/${owner.orgSlug}/projects/crud-proj`);
    expect(getRes.status).toBe(200);
    const detail = (await getRes.json()) as ProjectDetailResponse;
    expect(detail.project.id).toBe(created.project.id);
    expect(detail.environments).toHaveLength(3);

    // Rename project (PATCH)
    const patchRes = await api(`/v1/orgs/${owner.orgSlug}/projects/crud-proj`, {
      method: "PATCH",
      body: JSON.stringify({ name: "Renamed Project" }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as ProjectPatchResponse;
    expect(patched.project.name).toBe("Renamed Project");

    // Create custom environment
    const envRes = await api(`/v1/orgs/${owner.orgSlug}/projects/crud-proj/envs`, {
      method: "POST",
      body: JSON.stringify({ slug: "preview", name: "Preview" }),
    });
    expect(envRes.status).toBe(201);
    const createdEnv = (await envRes.json()) as EnvironmentCreateResponse;
    expect(createdEnv.environment).toMatchObject({ slug: "preview", name: "Preview", position: 3, revision: 0 });

    // Duplicate env slug -> 409
    const dupEnv = await api(`/v1/orgs/${owner.orgSlug}/projects/crud-proj/envs`, {
      method: "POST",
      body: JSON.stringify({ slug: "preview", name: "Preview 2" }),
    });
    expect(dupEnv.status).toBe(409);

    // Add a secret to preview, then attempt delete without force -> 409
    const put = await api(`/v1/orgs/${owner.orgSlug}/projects/crud-proj/envs/preview/secrets/FOO`, {
      method: "PUT",
      body: JSON.stringify({ value: "bar" }),
    });
    expect(put.status).toBe(201);

    const delBlocked = await api(`/v1/orgs/${owner.orgSlug}/projects/crud-proj/envs/preview`, { method: "DELETE" });
    expect(delBlocked.status).toBe(409);

    // Delete with ?force=true -> 204
    const delForced = await api(`/v1/orgs/${owner.orgSlug}/projects/crud-proj/envs/preview?force=true`, {
      method: "DELETE",
    });
    expect(delForced.status).toBe(204);

    // Soft-delete project -> 204, subsequent GET -> 404, slug can be reused
    const delProj = await api(`/v1/orgs/${owner.orgSlug}/projects/crud-proj`, { method: "DELETE" });
    expect(delProj.status).toBe(204);
    expect((await api(`/v1/orgs/${owner.orgSlug}/projects/crud-proj`)).status).toBe(404);

    const recreate = await api(`/v1/orgs/${owner.orgSlug}/projects`, {
      method: "POST",
      body: JSON.stringify({ slug: "crud-proj", name: "Reborn" }),
    });
    expect(recreate.status).toBe(201);
  });

  test("create/update bumps version and revision; If-Match mismatch -> 412; reveal sends private no-store and audits", async () => {
    const pRes = await api(`/v1/orgs/${owner.orgSlug}/projects`, {
      method: "POST",
      body: JSON.stringify({ slug: "sec-ops", name: "Sec Ops" }),
    });
    const proj = (await pRes.json()) as ProjectDetailResponse;
    const devId = proj.environments.find((e) => e.slug === "dev")?.id as string;
    const envBase = `/v1/orgs/${owner.orgSlug}/projects/sec-ops/envs/dev`;

    // Create -> 201, v1, revision 1
    const c1 = await api(`${envBase}/secrets/DATABASE_URL`, {
      method: "PUT",
      body: JSON.stringify({ value: "postgres://v1" }),
    });
    expect(c1.status).toBe(201);
    expect((await c1.json()) as SecretWriteResponse).toEqual({ key: "DATABASE_URL", version: 1 });
    expect(t.db.select().from(environments).where(eq(environments.id, devId)).get()?.revision).toBe(1);

    const row1 = t.db
      .select()
      .from(secrets)
      .where(and(eq(secrets.environmentId, devId), eq(secrets.key, "DATABASE_URL")))
      .get();
    expect(row1).toBeDefined();

    // Update -> 200, v2, revision 2, fresh DEK
    const u1 = await api(`${envBase}/secrets/DATABASE_URL`, {
      method: "PUT",
      body: JSON.stringify({ value: "postgres://v2" }),
    });
    expect(u1.status).toBe(200);
    expect((await u1.json()) as SecretWriteResponse).toEqual({ key: "DATABASE_URL", version: 2 });
    expect(t.db.select().from(environments).where(eq(environments.id, devId)).get()?.revision).toBe(2);

    const row2 = t.db
      .select()
      .from(secrets)
      .where(and(eq(secrets.environmentId, devId), eq(secrets.key, "DATABASE_URL")))
      .get();
    expect(row2?.wrappedDek).not.toEqual(row1?.wrappedDek);

    // If-Match mismatch -> 412 precondition_failed, no change
    const badMatch = await api(`${envBase}/secrets/DATABASE_URL`, {
      method: "PUT",
      headers: { "if-match": '"1"' },
      body: JSON.stringify({ value: "postgres://stale" }),
    });
    expect(badMatch.status).toBe(412);
    expect(((await badMatch.json()) as { error: { code: string } }).error.code).toBe("precondition_failed");
    expect(t.db.select().from(environments).where(eq(environments.id, devId)).get()?.revision).toBe(2);

    // If-Match on nonexistent key -> 412
    const missingMatch = await api(`${envBase}/secrets/DOES_NOT_EXIST`, {
      method: "PUT",
      headers: { "if-match": '"1"' },
      body: JSON.stringify({ value: "x" }),
    });
    expect(missingMatch.status).toBe(412);

    // If-Match matching current version -> 200, v3
    const goodMatch = await api(`${envBase}/secrets/DATABASE_URL`, {
      method: "PUT",
      headers: { "if-match": '"2"' },
      body: JSON.stringify({ value: "postgres://v3" }),
    });
    expect(goodMatch.status).toBe(200);
    expect((await goodMatch.json()) as SecretWriteResponse).toEqual({ key: "DATABASE_URL", version: 3 });

    // Reveal -> 200, private no-store, value matches, audit row written
    const reveal = await api(`${envBase}/secrets/DATABASE_URL`);
    expect(reveal.status).toBe(200);
    expect(reveal.headers.get("cache-control")).toBe("private, no-store");
    const revBody = (await reveal.json()) as SecretRevealResponse;
    expect(revBody.key).toBe("DATABASE_URL");
    expect(revBody.value).toBe("postgres://v3");
    expect(revBody.version).toBe(3);
    expect(revBody.updatedBy).toEqual({ type: "token", id: owner.tokenId, name: "test" });

    // Audit rows written with actor snapshots and no secret values
    const audits = t.db.select().from(auditLog).where(eq(auditLog.projectId, proj.project.id)).all();
    const actions = audits.map((a) => a.action);
    expect(actions).toContain("secret.create");
    expect(actions).toContain("secret.update");
    expect(actions).toContain("secret.reveal");
    const auditDump = JSON.stringify(audits);
    expect(auditDump).not.toContain("postgres://v1");
    expect(auditDump).not.toContain("postgres://v2");
    expect(auditDump).not.toContain("postgres://v3");
  });

  test("key and value validation rejects QUICKIE_ prefix, invalid key names, and > 64 KiB values", async () => {
    await api(`/v1/orgs/${owner.orgSlug}/projects`, {
      method: "POST",
      body: JSON.stringify({ slug: "val-proj", name: "Validation" }),
    });
    const envBase = `/v1/orgs/${owner.orgSlug}/projects/val-proj/envs/dev`;

    for (const badKey of ["QUICKIE_TOKEN", "QUICKIE_", "lowercase", "1DIGIT", "HAS-DASH", "A".repeat(257)]) {
      const res = await api(`${envBase}/secrets/${badKey}`, {
        method: "PUT",
        body: JSON.stringify({ value: "ok" }),
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe("validation_failed");
    }

    const hugeSecret = `SECRET_MARKER_${"x".repeat(65_536)}`;
    const tooBig = await api(`${envBase}/secrets/BIG_VAL`, {
      method: "PUT",
      body: JSON.stringify({ value: hugeSecret }),
    });
    expect(tooBig.status).toBe(400);
    const errText = await tooBig.text();
    expect(errText).toContain("validation_failed");
    expect(errText).not.toContain("SECRET_MARKER_");
  });

  test("delete keeps a version; retention keeps 10; restore creates a new version with the old value", async () => {
    await api(`/v1/orgs/${owner.orgSlug}/projects`, {
      method: "POST",
      body: JSON.stringify({ slug: "ver-proj", name: "Versions" }),
    });
    const envBase = `/v1/orgs/${owner.orgSlug}/projects/ver-proj/envs/dev`;

    // Write v1..v13 -> 12 snapshots written, retention keeps 10 (v12 down to v3)
    for (let v = 1; v <= 13; v++) {
      const r = await api(`${envBase}/secrets/ROTATED`, {
        method: "PUT",
        body: JSON.stringify({ value: `val-v${v}` }),
      });
      expect(r.status).toBe(v === 1 ? 201 : 200);
      expect(((await r.json()) as SecretWriteResponse).version).toBe(v);
    }

    const versRes = await api(`${envBase}/secrets/ROTATED/versions`);
    expect(versRes.status).toBe(200);
    const vers = (await versRes.json()) as SecretVersionsResponse;
    expect(vers.versions).toHaveLength(10);
    expect(vers.versions.map((v) => v.version)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
    expect(vers.versions.every((v) => v.deleted === false)).toBe(true);
    // Versions response must never leak secret values
    expect(JSON.stringify(vers)).not.toContain("val-v");

    // Restore live secret to v5 -> creates v14 with value "val-v5"
    const restLive = await api(`${envBase}/secrets/ROTATED/restore`, {
      method: "POST",
      body: JSON.stringify({ version: 5 }),
    });
    expect(restLive.status).toBe(200);
    expect((await restLive.json()) as SecretWriteResponse).toEqual({ key: "ROTATED", version: 14 });
    const revealedLive = (await (await api(`${envBase}/secrets/ROTATED`)).json()) as SecretRevealResponse;
    expect(revealedLive.value).toBe("val-v5");
    expect(revealedLive.version).toBe(14);

    // Delete -> 204, keeps deleted version (v14 with deleted=true), retention still 10
    const del = await api(`${envBase}/secrets/ROTATED`, { method: "DELETE" });
    expect(del.status).toBe(204);
    expect((await api(`${envBase}/secrets/ROTATED`)).status).toBe(404);

    const afterDel = (await (await api(`${envBase}/secrets/ROTATED/versions`)).json()) as SecretVersionsResponse;
    expect(afterDel.versions).toHaveLength(10);
    expect(afterDel.versions[0]?.version).toBe(14);
    expect(afterDel.versions[0]?.deleted).toBe(true);

    // Restore a deleted secret from v10 -> creates v15 carrying "val-v10"
    const restDeleted = await api(`${envBase}/secrets/ROTATED/restore`, {
      method: "POST",
      body: JSON.stringify({ version: 10 }),
    });
    expect(restDeleted.status).toBe(200);
    expect((await restDeleted.json()) as SecretWriteResponse).toEqual({ key: "ROTATED", version: 15 });
    const revealedDeleted = (await (await api(`${envBase}/secrets/ROTATED`)).json()) as SecretRevealResponse;
    expect(revealedDeleted.value).toBe("val-v10");
    expect(revealedDeleted.version).toBe(15);

    // Nonexistent version -> 404
    const missingVer = await api(`${envBase}/secrets/ROTATED/restore`, {
      method: "POST",
      body: JSON.stringify({ version: 1 }), // pruned
    });
    expect(missingVer.status).toBe(404);
  });

  test("batch is atomic: all succeed together or all roll back on invalid entry", async () => {
    const pRes = await api(`/v1/orgs/${owner.orgSlug}/projects`, {
      method: "POST",
      body: JSON.stringify({ slug: "batch-proj", name: "Batch" }),
    });
    const proj = (await pRes.json()) as ProjectDetailResponse;
    const devId = proj.environments.find((e) => e.slug === "dev")?.id as string;
    const envBase = `/v1/orgs/${owner.orgSlug}/projects/batch-proj/envs/dev`;

    await api(`${envBase}/secrets/EXISTING`, { method: "PUT", body: JSON.stringify({ value: "old" }) });
    await api(`${envBase}/secrets/TO_DELETE`, { method: "PUT", body: JSON.stringify({ value: "bye" }) });
    const revBeforeFail = t.db.select().from(environments).where(eq(environments.id, devId)).get()?.revision;

    // Invalid batch (mix of valid + QUICKIE_ reserved key + delete) -> 400 and ZERO changes
    const badBatch = await api(`${envBase}/secrets/batch`, {
      method: "POST",
      body: JSON.stringify({
        upsert: { GOOD_NEW: "1", QUICKIE_NOPE: "2" },
        delete: ["TO_DELETE"],
      }),
    });
    expect(badBatch.status).toBe(400);
    expect(t.db.select().from(environments).where(eq(environments.id, devId)).get()?.revision).toBe(revBeforeFail);
    expect((await api(`${envBase}/secrets/GOOD_NEW`)).status).toBe(404);
    expect((await api(`${envBase}/secrets/TO_DELETE`)).status).toBe(200);

    // Overlapping upsert + delete -> 400 and ZERO changes
    const overlapBatch = await api(`${envBase}/secrets/batch`, {
      method: "POST",
      body: JSON.stringify({ upsert: { A: "1" }, delete: ["A"] }),
    });
    expect(overlapBatch.status).toBe(400);
    expect(t.db.select().from(environments).where(eq(environments.id, devId)).get()?.revision).toBe(revBeforeFail);

    // Valid batch -> single transaction, creates/updates/deletes, bumps revision by 1
    const goodBatch = await api(`${envBase}/secrets/batch`, {
      method: "POST",
      body: JSON.stringify({
        upsert: { NEW_ONE: "val1", EXISTING: "updated-val" },
        delete: ["TO_DELETE", "NEVER_EXISTED"],
      }),
    });
    expect(goodBatch.status).toBe(200);
    const out = (await goodBatch.json()) as SecretBatchResponse;
    expect(out).toEqual({
      created: ["NEW_ONE"],
      updated: ["EXISTING"],
      deleted: ["TO_DELETE"],
      revision: (revBeforeFail ?? 0) + 1,
    });

    const exp = (await (await api(`${envBase}/export`)).json()) as Record<string, string>;
    expect(exp).toEqual({ EXISTING: "updated-val", NEW_ONE: "val1" });

    // Audit row carries keys only, never values
    const batchAudit = t.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.projectId, proj.project.id), eq(auditLog.action, "secrets.batch")))
      .get();
    expect(batchAudit).toBeDefined();
    expect(JSON.parse(batchAudit?.metadata ?? "{}")).toEqual({
      created: ["NEW_ONE"],
      updated: ["EXISTING"],
      deleted: ["TO_DELETE"],
    });
  });

  test("copy re-encrypts with fresh DEK under target AAD context and enforces source secret.read", async () => {
    const srcProj = (await (
      await api(`/v1/orgs/${owner.orgSlug}/projects`, {
        method: "POST",
        body: JSON.stringify({ slug: "copy-src", name: "Copy Src" }),
      })
    ).json()) as ProjectDetailResponse;
    const dstProj = (await (
      await api(`/v1/orgs/${owner.orgSlug}/projects`, {
        method: "POST",
        body: JSON.stringify({ slug: "copy-dst", name: "Copy Dst" }),
      })
    ).json()) as ProjectDetailResponse;

    const srcDevId = srcProj.environments.find((e) => e.slug === "dev")?.id as string;
    const dstStagingId = dstProj.environments.find((e) => e.slug === "staging")?.id as string;

    await api(`/v1/orgs/${owner.orgSlug}/projects/copy-src/envs/dev/secrets/batch`, {
      method: "POST",
      body: JSON.stringify({ upsert: { SHARED: "from-src", ONLY_SRC: "src-secret" } }),
    });
    await api(`/v1/orgs/${owner.orgSlug}/projects/copy-dst/envs/staging/secrets/SHARED`, {
      method: "PUT",
      body: JSON.stringify({ value: "existing-dst" }),
    });

    // Token restricted to copy-dst cannot read copy-src -> 404
    const dstOnlyToken = createApiToken(t.db, {
      orgId: owner.orgId,
      userId: owner.userId,
      name: "dst-only",
      scope: "write",
      projectId: dstProj.project.id,
    }).token;
    const deniedCopy = await api(
      `/v1/orgs/${owner.orgSlug}/projects/copy-dst/envs/staging/secrets/copy`,
      {
        method: "POST",
        body: JSON.stringify({ fromProject: "copy-src", fromEnv: "dev", overwrite: false }),
      },
      dstOnlyToken,
    );
    expect(deniedCopy.status).toBe(404);

    // Copy with overwrite: false -> copies ONLY_SRC, skips SHARED
    const c1 = await api(`/v1/orgs/${owner.orgSlug}/projects/copy-dst/envs/staging/secrets/copy`, {
      method: "POST",
      body: JSON.stringify({ fromProject: "copy-src", fromEnv: "dev", overwrite: false }),
    });
    expect(c1.status).toBe(200);
    expect((await c1.json()) as SecretCopyResponse).toMatchObject({
      copied: ["ONLY_SRC"],
      skipped: ["SHARED"],
    });

    // Ciphertext and wrapped_dek are freshly sealed under target AAD context
    const srcRow = t.db
      .select()
      .from(secrets)
      .where(and(eq(secrets.environmentId, srcDevId), eq(secrets.key, "ONLY_SRC")))
      .get();
    const dstRow = t.db
      .select()
      .from(secrets)
      .where(and(eq(secrets.environmentId, dstStagingId), eq(secrets.key, "ONLY_SRC")))
      .get();
    expect(srcRow).toBeDefined();
    expect(dstRow).toBeDefined();
    expect(dstRow?.id).not.toBe(srcRow?.id);
    expect(dstRow?.ciphertext).not.toEqual(srcRow?.ciphertext);
    expect(dstRow?.wrappedDek).not.toEqual(srcRow?.wrappedDek);

    // Target decrypts cleanly; SHARED was preserved
    const exp1 = (await (
      await api(`/v1/orgs/${owner.orgSlug}/projects/copy-dst/envs/staging/export`)
    ).json()) as Record<string, string>;
    expect(exp1).toEqual({ ONLY_SRC: "src-secret", SHARED: "existing-dst" });

    // Copy with overwrite: true -> overwrites SHARED
    const c2 = await api(`/v1/orgs/${owner.orgSlug}/projects/copy-dst/envs/staging/secrets/copy`, {
      method: "POST",
      body: JSON.stringify({ fromProject: "copy-src", fromEnv: "dev", overwrite: true }),
    });
    expect(c2.status).toBe(200);
    expect((await c2.json()) as SecretCopyResponse).toMatchObject({
      copied: ["ONLY_SRC", "SHARED"],
      skipped: [],
    });

    const exp2 = (await (
      await api(`/v1/orgs/${owner.orgSlug}/projects/copy-dst/envs/staging/export`)
    ).json()) as Record<string, string>;
    expect(exp2).toEqual({ ONLY_SRC: "src-secret", SHARED: "from-src" });

    // Deleting source does not affect target (copy, not link)
    await api(`/v1/orgs/${owner.orgSlug}/projects/copy-src/envs/dev/secrets/ONLY_SRC`, { method: "DELETE" });
    const revDst = (await (
      await api(`/v1/orgs/${owner.orgSlug}/projects/copy-dst/envs/staging/secrets/ONLY_SRC`)
    ).json()) as SecretRevealResponse;
    expect(revDst.value).toBe("src-secret");
  });
});
