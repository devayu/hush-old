import { createEnvSchema, type EnvironmentCreateResponse } from "@quickie/shared";
import { Hono } from "hono";
import { authorize } from "../auth/policy";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { audit } from "../services/audit";
import { createEnvironment, deleteEnvironment } from "../services/projects";
import { parseJson } from "./validate";

/** Mounted at `/v1/orgs/:org/projects/:project/envs`. */
export function envRoutes(db: Db) {
  const app = new Hono<AppEnv>();

  app.post("/", async (c) => {
    const org = c.get("org");
    const project = c.get("project");
    authorize(c.get("principal"), "env.write", { orgId: org.id, projectId: project.id }, org.role);
    const input = await parseJson(c, createEnvSchema);
    const environment = createEnvironment(
      db,
      { orgId: org.id, projectId: project.id, slug: input.slug, name: input.name },
      (tx, env) => {
        audit(tx, c, "env.create", {
          orgId: org.id,
          projectId: project.id,
          environmentId: env.id,
          projectSlug: project.slug,
          environmentSlug: env.slug,
        });
      },
    );
    const body: EnvironmentCreateResponse = { environment };
    return c.json(body, 201);
  });

  app.delete("/:env", (c) => {
    const org = c.get("org");
    const project = c.get("project");
    const env = c.get("environment");
    authorize(
      c.get("principal"),
      "env.write",
      { orgId: org.id, projectId: project.id, environmentId: env.id },
      org.role,
    );
    const force = c.req.query("force") === "true";
    deleteEnvironment(db, { projectId: project.id, environmentId: env.id, force }, (tx, { secretCount }) => {
      audit(tx, c, "env.delete", {
        orgId: org.id,
        projectId: project.id,
        environmentId: env.id,
        projectSlug: project.slug,
        environmentSlug: env.slug,
        metadata: { force, secretCount },
      });
    });
    return c.body(null, 204);
  });

  return app;
}
