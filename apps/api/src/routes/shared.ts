import { SHARED_PROJECT } from "@hush/shared";
import { Hono } from "hono";
import { authorize } from "../auth/policy";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { listSharedKeys } from "../services/shared-keys";

/**
 * Mounted at `/v1/orgs/:org/shared`: names, versions, who uses each key and when it was last read. Values are saved and
 * opened like any other secret, in the project `SHARED_PROJECT`.
 */
export function sharedRoutes(db: Db) {
  const app = new Hono<AppEnv>();
  app.get("/", (c) => {
    const org = c.get("org");
    // It names other projects, so a token for one project gets a 404.
    authorize(c.get("principal"), "secret.list", { orgId: org.id, projectId: SHARED_PROJECT }, org.role);
    return c.json(listSharedKeys(db, org.id));
  });
  return app;
}
