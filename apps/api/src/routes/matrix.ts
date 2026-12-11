import { Hono } from "hono";
import { authorize } from "../auth/policy";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { getProjectMatrix } from "../services/stats";

/** Mounted at `/v1/orgs/:org/projects/:project/matrix`. */
export function matrixRoutes(db: Db) {
  const app = new Hono<AppEnv>();

  app.get("/", (c) => {
    const org = c.get("org");
    const project = c.get("project");
    authorize(c.get("principal"), "secret.list", { orgId: org.id, projectId: project.id }, org.role);
    return c.json(getProjectMatrix(db, org.id, project.id));
  });

  return app;
}
