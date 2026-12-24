import {
  createProjectSchema,
  type ProjectDetailResponse,
  type ProjectPatchResponse,
  type ProjectsListResponse,
  updateProjectSchema,
} from "@hush/shared";
import { Hono } from "hono";
import { allowedProjectId, authorize } from "../auth/policy";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { audit } from "../services/audit";
import {
  createProject,
  listProjectEnvironments,
  renameProject,
  serializeProject,
  softDeleteProject,
} from "../services/projects";
import { listProjectsWithStats } from "../services/stats";
import { linkStates } from "../vercel/links";
import { parseJson } from "./validate";

/** Mounted at `/v1/orgs/:org/projects`. */
export function projectRoutes(db: Db) {
  const app = new Hono<AppEnv>();

  app.get("/", (c) => {
    const org = c.get("org");
    const principal = c.get("principal");
    authorize(principal, "project.read", { orgId: org.id }, org.role);
    const body: ProjectsListResponse = {
      projects: listProjectsWithStats(db, org.id, allowedProjectId(principal)),
    };
    return c.json(body);
  });

  app.post("/", async (c) => {
    const org = c.get("org");
    const principal = c.get("principal");
    authorize(principal, "project.write", { orgId: org.id }, org.role);
    const input = await parseJson(c, createProjectSchema);
    const created = createProject(
      db,
      { orgId: org.id, slug: input.slug, name: input.name, createdBy: principal.userId },
      (tx, { project }) => {
        audit(tx, c, "project.create", {
          orgId: org.id,
          projectId: project.id,
          projectSlug: project.slug,
        });
      },
    );
    const body: ProjectDetailResponse = {
      project: created.project,
      environments: created.environmentList,
      vercel: null,
    };
    return c.json(body, 201);
  });

  app.get("/:project", (c) => {
    const org = c.get("org");
    const project = c.get("project");
    const principal = c.get("principal");
    authorize(principal, "project.read", { orgId: org.id, projectId: project.id }, org.role);
    const body: ProjectDetailResponse = {
      project: serializeProject(project),
      environments: listProjectEnvironments(db, project.id),
      // Names keys of every environment, which a token limited to one must not see.
      vercel: principal.kind === "session" ? (linkStates(db, org.id, project.id)[0] ?? null) : null,
    };
    return c.json(body);
  });

  app.patch("/:project", async (c) => {
    const org = c.get("org");
    const project = c.get("project");
    authorize(c.get("principal"), "project.write", { orgId: org.id, projectId: project.id }, org.role);
    const input = await parseJson(c, updateProjectSchema);
    const updated = renameProject(db, project.id, input.name, (tx) => {
      audit(tx, c, "project.update", {
        orgId: org.id,
        projectId: project.id,
        projectSlug: project.slug,
        metadata: { name: input.name },
      });
    });
    const body: ProjectPatchResponse = { project: updated };
    return c.json(body);
  });

  app.delete("/:project", (c) => {
    const org = c.get("org");
    const project = c.get("project");
    authorize(c.get("principal"), "project.delete", { orgId: org.id, projectId: project.id }, org.role);
    softDeleteProject(db, project.id, (tx) => {
      audit(tx, c, "project.delete", {
        orgId: org.id,
        projectId: project.id,
        projectSlug: project.slug,
      });
    });
    return c.body(null, 204);
  });

  return app;
}
