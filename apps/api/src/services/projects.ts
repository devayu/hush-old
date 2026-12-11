import { isValidSlug } from "@quickie/shared";
import type { Db } from "../db/client";
import { environments, projects } from "../db/schema";
import { HttpError } from "../errors";
import { newId } from "../ids";

const DEFAULT_ENVS = [
  { slug: "dev", name: "Development" },
  { slug: "staging", name: "Staging" },
  { slug: "prod", name: "Production" },
] as const;

/** Create a project with `dev`, `staging`, `prod` environments in one transaction. */
export function createProject(
  db: Db,
  opts: { orgId: string; slug: string; name: string; createdBy: string },
): { projectId: string; environments: Record<string, string> } {
  if (!isValidSlug(opts.slug)) throw new HttpError(400, "validation_failed", "Invalid project slug.");
  return db.transaction((tx) => {
    const now = new Date();
    const projectId = newId();
    tx.insert(projects)
      .values({
        id: projectId,
        orgId: opts.orgId,
        slug: opts.slug,
        name: opts.name,
        createdBy: opts.createdBy,
        createdAt: now,
        updatedAt: now,
        secretsUpdatedAt: now,
      })
      .run();
    const envs: Record<string, string> = {};
    DEFAULT_ENVS.forEach((e, position) => {
      const id = newId();
      tx.insert(environments)
        .values({ id, orgId: opts.orgId, projectId, slug: e.slug, name: e.name, position, createdAt: now })
        .run();
      envs[e.slug] = id;
    });
    return { projectId, environments: envs };
  });
}
