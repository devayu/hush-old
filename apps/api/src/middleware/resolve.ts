import { type Role, SHARED_PROJECT } from "@hush/shared";
import { and, eq, isNull } from "drizzle-orm";
import { createMiddleware } from "hono/factory";
import { authorize } from "../auth/policy";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { environments, orgMembers, orgs, projects } from "../db/schema";
import { notFound } from "../errors";
import { ensureSharedVault } from "../services/shared-keys";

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

/** What works in the hidden project with the shared keys. The rest would rename it, delete it or export it whole. */
const SHARED_PATHS = /\/envs\/[^/]+\/secrets(?!\/copy$)(\/|$)/;

/** Project by slug, scoped to the resolved org. */
export function resolveProject(db: Db) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const org = c.get("org");
    const slug = c.req.param("project") ?? "";
    let project = db
      .select()
      .from(projects)
      .where(and(eq(projects.orgId, org.id), eq(projects.slug, slug), isNull(projects.deletedAt)))
      .get();
    if (slug === SHARED_PROJECT) {
      if (!SHARED_PATHS.test(c.req.path)) throw notFound();
      if (!project && c.req.method !== "GET") {
        const p = c.get("principal");
        // A token for one project has no business here, and must not find out more than that.
        authorize(p, "secret.write", { orgId: org.id, projectId: SHARED_PROJECT }, org.role);
        project = ensureSharedVault(db, org.id, p.userId);
      }
    }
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
