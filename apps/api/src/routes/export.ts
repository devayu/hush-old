import type { ExportResponse } from "@hush/shared";
import { Hono } from "hono";
import { authorize } from "../auth/policy";
import type { AppEnv } from "../context";
import type { Vault } from "../crypto/vault";
import type { Db } from "../db/client";
import { HttpError } from "../errors";
import { audit } from "../services/audit";
import type { Reads } from "../services/reads";
import { exportEnvironment, type OpenSecretFn } from "../services/secrets";

function matchesIfNoneMatch(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header
    .split(",")
    .map((t) => t.trim())
    .some((t) => t === etag);
}

/**
 * GET E/export. 304 when `If-None-Match` matches `W/"<envId>:<revision>"`,
 * checked after authorization and before any decryption. A 304 lets the caller keep using
 * values it already holds, so it is audited too, with `{ unchanged: true }`.
 */
export function exportRoutes(db: Db, vault: Vault, reads: Reads, openSecretFn?: OpenSecretFn) {
  const app = new Hono<AppEnv>();
  app.get("/export", async (c) => {
    const org = c.get("org");
    const project = c.get("project");
    const env = c.get("environment");
    authorize(
      c.get("principal"),
      "secret.export",
      { orgId: org.id, projectId: project.id, environmentId: env.id },
      org.role,
    );
    // The dashboard opens one secret at a time. Everything at once is for machines, so no browser session gets it.
    if (c.get("principal").kind === "session") {
      throw new HttpError(403, "forbidden", "Use an API token to export secrets.");
    }

    const etag = `W/"${env.id}:${env.revision}"`;
    c.header("ETag", etag);
    c.header("Cache-Control", "private, no-store");
    const ref = { orgId: org.id, projectId: project.id, environmentId: env.id };
    const record = (metadata: Record<string, unknown>) =>
      audit(db, c, "secrets.export", { ...ref, projectSlug: project.slug, environmentSlug: env.slug, metadata });

    if (matchesIfNoneMatch(c.req.header("if-none-match"), etag)) {
      record({ unchanged: true });
      return c.body(null, 304);
    }

    const body: ExportResponse = await vault.read(ref, (kr) => exportEnvironment(db, kr, ref, openSecretFn));
    const keys = Object.keys(body);
    reads.export(c, env.id);
    record({ count: keys.length });
    return c.json(body);
  });
  return app;
}
