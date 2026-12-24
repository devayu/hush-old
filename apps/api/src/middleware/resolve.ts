import type { Role } from "@hush/shared";
import { and, eq, isNull } from "drizzle-orm";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { environments, orgMembers, orgs, projects } from "../db/schema";
import { notFound } from "../errors";

/** Org by slug + membership. Missing, deleted, foreign = 404. */
export function resolveOrg(db: Db) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const p = c.get("principal");
    const slug = c.req.param("org") ?? "";
    const row = db
      .select({ org: orgs, role: orgMembers.role })
      .from(orgs)
      .innerJoin(orgMembers, and(eq(orgMembers.orgId, orgs.id), eq(orgMembers.userId, p.userId)))
      .where(and(eq(orgs.slug, slug), isNull(orgs.deletedAt)))
      .get();
    if (!row) throw notFound();
    if (p.kind === "token" && p.orgId !== row.org.id) throw notFound();
    c.set("org", { ...row.org, role: row.role as Role });
    await next();
  });
}

/** Project by slug, scoped to the resolved org. */
export function resolveProject(db: Db) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const org = c.get("org");
    const project = db
      .select()
      .from(projects)
      .where(
        and(eq(projects.orgId, org.id), eq(projects.slug, c.req.param("project") ?? ""), isNull(projects.deletedAt)),
      )
      .get();
    if (!project) throw notFound();
    c.set("project", project);
    await next();
  });
}

/** Environment by slug, scoped to the resolved org and project. */
export function resolveEnv(db: Db) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const org = c.get("org");
    const project = c.get("project");
    const env = db
      .select()
      .from(environments)
      .where(
        and(
          eq(environments.orgId, org.id),
          eq(environments.projectId, project.id),
          eq(environments.slug, c.req.param("env") ?? ""),
        ),
      )
      .get();
    if (!env) throw notFound();
    c.set("environment", env);
    await next();
  });
}
