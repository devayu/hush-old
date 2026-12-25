import { type EnvironmentRecord, isValidSlug, type ProjectRecord } from "@hush/shared";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { environments, projects, secretLinks, secrets, vercelLinks } from "../db/schema";
import { HttpError } from "../errors";
import { newId } from "../ids";
import type { DbOrTx } from "./audit";
import { assertRoomForEnvironment, assertRoomForProject } from "./quota";

export const DEFAULT_ENVS = [
  { slug: "dev", name: "Development" },
  { slug: "staging", name: "Staging" },
  { slug: "prod", name: "Production" },
] as const;

export function serializeProject(p: typeof projects.$inferSelect): ProjectRecord {
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    secretsUpdatedAt: p.secretsUpdatedAt.toISOString(),
  };
}

function serializeEnvironment(e: typeof environments.$inferSelect): EnvironmentRecord {
  return {
    id: e.id,
    slug: e.slug,
    name: e.name,
    position: e.position,
    revision: e.revision,
  };
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = (err as { code?: string }).code;
  return code === "SQLITE_CONSTRAINT_UNIQUE" || err.message.includes("UNIQUE constraint failed");
}

/** The rows of a new project, with its environments. */
export function createProjectRow(
  tx: Pick<Db, "insert">,
  opts: { orgId: string; slug: string; name: string; createdBy: string; kind?: "project" | "shared" },
) {
  const now = new Date();
  const project: typeof projects.$inferSelect = {
    id: newId(),
    orgId: opts.orgId,
    slug: opts.slug,
    name: opts.name,
    kind: opts.kind ?? "project",
    createdBy: opts.createdBy,
    createdAt: now,
    updatedAt: now,
    secretsUpdatedAt: now,
    deletedAt: null,
  };
  tx.insert(projects).values(project).run();
  const envs = DEFAULT_ENVS.map((e, position): typeof environments.$inferSelect => ({
    id: newId(),
    orgId: opts.orgId,
    projectId: project.id,
    ...e,
    position,
    revision: 0,
    createdAt: now,
  }));
  tx.insert(environments).values(envs).run();
  return { project, envs };
}

/** Create a project with `dev`, `staging`, `prod` environments in one transaction. */
export function createProject(
  db: Db,
  opts: { orgId: string; slug: string; name: string; createdBy: string },
  onTx?: (
    tx: DbOrTx,
    created: { project: typeof projects.$inferSelect; envs: (typeof environments.$inferSelect)[] },
  ) => void,
): {
  projectId: string;
  environments: Record<string, string>;
  project: ProjectRecord;
  environmentList: EnvironmentRecord[];
} {
  if (!isValidSlug(opts.slug)) throw new HttpError(400, "validation_failed", "Invalid project slug.");
  try {
    return db.transaction((tx) => {
      const existing = tx
        .select({ id: projects.id })
        .from(projects)
        .where(and(eq(projects.orgId, opts.orgId), eq(projects.slug, opts.slug), isNull(projects.deletedAt)))
        .get();
      if (existing) {
        throw new HttpError(409, "conflict", "A project with this slug already exists.");
      }
      assertRoomForProject(tx, opts.orgId);

      const { project: projectRow, envs: envRows } = createProjectRow(tx, opts);
      onTx?.(tx, { project: projectRow, envs: envRows });

      return {
        projectId: projectRow.id,
        environments: Object.fromEntries(envRows.map((e) => [e.slug, e.id])),
        project: serializeProject(projectRow),
        environmentList: envRows.map(serializeEnvironment),
      };
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new HttpError(409, "conflict", "A project with this slug already exists.");
    }
    throw err;
  }
}

export function listProjectEnvironments(db: Db, projectId: string): EnvironmentRecord[] {
  return db
    .select()
    .from(environments)
    .where(eq(environments.projectId, projectId))
    .orderBy(asc(environments.position), asc(environments.slug))
    .all()
    .map(serializeEnvironment);
}

/** Rename a project: updates `name` and `updated_at` ONLY (never `secrets_updated_at`). */
export function renameProject(
  db: Db,
  projectId: string,
  name: string,
  onTx?: (tx: DbOrTx, updated: typeof projects.$inferSelect) => void,
): ProjectRecord {
  return db.transaction((tx) => {
    const now = new Date();
    const updated = tx
      .update(projects)
      .set({ name, updatedAt: now })
      .where(and(eq(projects.id, projectId), isNull(projects.deletedAt)))
      .returning()
      .get();
    if (!updated) throw new HttpError(404, "not_found", "Not found.");
    onTx?.(tx, updated);
    return serializeProject(updated);
  });
}

/** Hides a project. `eraseOldProjects` removes it for good 30 days later. */
export function softDeleteProject(db: Db, projectId: string, onTx?: (tx: DbOrTx) => void): void {
  db.transaction((tx) => {
    const now = new Date();
    const updated = tx
      .update(projects)
      .set({ deletedAt: now })
      .where(and(eq(projects.id, projectId), isNull(projects.deletedAt)))
      .returning({ id: projects.id })
      .get();
    if (!updated) throw new HttpError(404, "not_found", "Not found.");
    // Nothing more goes to Vercel, and the Vercel project is free to be linked again.
    tx.delete(vercelLinks).where(eq(vercelLinks.projectId, projectId)).run();
    onTx?.(tx);
  });
}

/** Create an environment inside a project at `max(position) + 1`. */
export function createEnvironment(
  db: Db,
  opts: { orgId: string; projectId: string; slug: string; name: string },
  onTx?: (tx: DbOrTx, env: typeof environments.$inferSelect) => void,
): EnvironmentRecord {
  if (!isValidSlug(opts.slug)) throw new HttpError(400, "validation_failed", "Invalid environment slug.");
  try {
    return db.transaction((tx) => {
      const existing = tx
        .select({ id: environments.id })
        .from(environments)
        .where(and(eq(environments.projectId, opts.projectId), eq(environments.slug, opts.slug)))
        .get();
      if (existing) {
        throw new HttpError(409, "conflict", "An environment with this slug already exists.");
      }
      assertRoomForEnvironment(tx, opts.projectId);

      const maxRow = tx
        .select({ maxPos: sql<number | null>`max(${environments.position})` })
        .from(environments)
        .where(eq(environments.projectId, opts.projectId))
        .get();
      const position = maxRow?.maxPos !== null && maxRow?.maxPos !== undefined ? Number(maxRow.maxPos) + 1 : 0;

      const envRow: typeof environments.$inferSelect = {
        id: newId(),
        orgId: opts.orgId,
        projectId: opts.projectId,
        slug: opts.slug,
        name: opts.name,
        position,
        revision: 0,
        createdAt: new Date(),
      };
      tx.insert(environments).values(envRow).run();
      onTx?.(tx, envRow);
      return serializeEnvironment(envRow);
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new HttpError(409, "conflict", "An environment with this slug already exists.");
    }
    throw err;
  }
}

/** Hard-delete an environment (409 if it has secrets unless `force` is true). */
export function deleteEnvironment(
  db: Db,
  opts: { projectId: string; environmentId: string; force: boolean },
  onTx?: (tx: DbOrTx, info: { secretCount: number }) => void,
): void {
  db.transaction((tx) => {
    const countRow = tx
      .select({ count: sql<number>`count(*)` })
      .from(secrets)
      .where(eq(secrets.environmentId, opts.environmentId))
      .get();
    const linkRow = tx
      .select({ count: sql<number>`count(*)` })
      .from(secretLinks)
      .where(eq(secretLinks.environmentId, opts.environmentId))
      .get();
    const secretCount = Number(countRow?.count ?? 0) + Number(linkRow?.count ?? 0);
    if (secretCount > 0 && !opts.force) {
      throw new HttpError(409, "conflict", "Environment has secrets. Pass ?force=true to delete it.");
    }
    const deleted = tx
      .delete(environments)
      .where(eq(environments.id, opts.environmentId))
      .returning({ id: environments.id })
      .get();
    if (!deleted) throw new HttpError(404, "not_found", "Not found.");
    if (secretCount > 0) {
      tx.update(projects).set({ secretsUpdatedAt: new Date() }).where(eq(projects.id, opts.projectId)).run();
    }
    onTx?.(tx, { secretCount });
  });
}
