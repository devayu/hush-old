import type { ExportResponse } from "@quickie/shared";
import { Hono } from "hono";
import { authorize } from "../auth/policy";
import type { AppEnv } from "../context";
import type { Keyring } from "../crypto/keyring";
import type { Db } from "../db/client";
import { audit } from "../services/audit";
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
 * checked after authorization and before any decryption.
 */
export function exportRoutes(db: Db, keyring: Keyring, openSecretFn?: OpenSecretFn) {
  const app = new Hono<AppEnv>();
  app.get("/export", (c) => {
    const org = c.get("org");
    const project = c.get("project");
    const env = c.get("environment");
    authorize(
      c.get("principal"),
      "secret.export",
      { orgId: org.id, projectId: project.id, environmentId: env.id },
      org.role,
    );

    const etag = `W/"${env.id}:${env.revision}"`;
    c.header("ETag", etag);
    c.header("Cache-Control", "private, no-store");
    if (matchesIfNoneMatch(c.req.header("if-none-match"), etag)) return c.body(null, 304);

    const ref = { orgId: org.id, projectId: project.id, environmentId: env.id };
    const body: ExportResponse = exportEnvironment(db, keyring, ref, openSecretFn);
    audit(db, c, "secrets.export", {
      ...ref,
      projectSlug: project.slug,
      environmentSlug: env.slug,
      metadata: { count: Object.keys(body).length },
    });
    return c.json(body);
  });
  return app;
}
