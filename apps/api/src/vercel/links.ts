import type { VercelLinkState, VercelProjectItem, VercelTarget, VercelTargetState } from "@hush/shared";
import { isValidSlug, RESERVED_PROJECT_SLUGS, slugFromVercelName, VERCEL_TARGETS } from "@hush/shared";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import {
  environments,
  projects,
  secretLinks,
  secrets,
  vercelConnections,
  vercelLinks,
  vercelTargets,
  vercelVars,
} from "../db/schema";
import { HttpError } from "../errors";
import type { AuditRowInput } from "../services/audit";
import { createProject } from "../services/projects";

export type Connection = typeof vercelConnections.$inferSelect;
type Reader = Pick<Db, "select">;

/** Writes the audit row of whoever caused the change: a person, or Vercel. */
export type WriteAudit = (
  tx: Pick<Db, "select" | "insert">,
  row: Pick<AuditRowInput, "action" | "orgId" | "projectId" | "projectSlug" | "metadata">,
) => void;

/** hush environments that feed Vercel unless someone chooses otherwise. Development stays off. */
const DEFAULTS: { target: VercelTarget; envs: string[] }[] = [
  { target: "production", envs: ["prod", "production"] },
  { target: "preview", envs: ["staging", "preview"] },
];

export const connectionOf = (db: Reader, orgId: string): Connection | undefined =>
  db.select().from(vercelConnections).where(eq(vercelConnections.orgId, orgId)).get();

/** Values take effect in deployments made after they changed. */
export function undeployedSince(t: Pick<typeof vercelTargets.$inferSelect, "changedAt" | "deployedAt">): Date | null {
  return t.changedAt && (!t.deployedAt || t.deployedAt < t.changedAt) ? t.changedAt : null;
}

/** The state of every link in an org, or of one project. */
export function linkStates(db: Reader, orgId: string, projectId?: string): VercelLinkState[] {
  const rows = db
    .select({
      projectId: projects.id,
      project: projects.slug,
      vercelId: vercelLinks.vercelProjectId,
      vercelName: vercelLinks.vercelProjectName,
      target: vercelTargets,
      env: environments.slug,
      revision: environments.revision,
      brokenAt: vercelConnections.brokenAt,
    })
    .from(vercelLinks)
    .innerJoin(projects, eq(projects.id, vercelLinks.projectId))
    .innerJoin(vercelConnections, eq(vercelConnections.id, vercelLinks.connectionId))
    .leftJoin(vercelTargets, eq(vercelTargets.projectId, vercelLinks.projectId))
    .leftJoin(environments, eq(environments.id, vercelTargets.environmentId))
    .where(
      and(eq(projects.orgId, orgId), isNull(projects.deletedAt), projectId ? eq(projects.id, projectId) : undefined),
    )
    .orderBy(asc(projects.slug))
    .all();
  const links = new Map<string, VercelLinkState>();
  for (const r of rows) {
    const link: VercelLinkState = links.get(r.projectId) ?? {
      project: r.project,
      vercelProject: { id: r.vercelId, name: r.vercelName },
      targets: [],
    };
    links.set(r.projectId, link);
    if (!r.target || r.env === null) continue;
    const done = r.target.syncedRevision === r.revision;
    link.targets.push({
      target: r.target.target,
      env: r.env,
      status: done ? "ok" : r.brokenAt ? "paused" : r.target.error ? "failed" : "pending",
      syncedAt: r.target.syncedAt?.toISOString() ?? null,
      error: done ? null : r.target.error,
      skipped: r.target.skipped,
      undeployedSince: r.target.target === "production" ? (undeployedSince(r.target)?.toISOString() ?? null) : null,
    } satisfies VercelTargetState);
  }
  const order = (t: VercelTargetState) => VERCEL_TARGETS.indexOf(t.target);
  for (const link of links.values()) link.targets.sort((a, b) => order(a) - order(b));
  return [...links.values()];
}

/** Sends everything again, whether or not hush thinks Vercel already has it. */
export function resetTargets(db: Pick<Db, "update">, projectIds: string[]): void {
  if (projectIds.length === 0) return;
  db.update(vercelTargets)
    .set({ syncedRevision: -1, error: null, attempts: 0, nextAttemptAt: null })
    .where(inArray(vercelTargets.projectId, projectIds))
    .run();
  db.update(vercelVars)
    .set({ version: sql`-abs(${vercelVars.version})` })
    .where(inArray(vercelVars.projectId, projectIds))
    .run();
}

/** Links a project, or changes its link. A target that is null stops being fed; its variables stay in Vercel. */
export function setLink(
  db: Db,
  conn: Connection,
  project: { id: string; slug: string },
  vercel: VercelProjectItem,
  envs: { [T in VercelTarget]: { id: string; slug: string } | null },
  record: WriteAudit,
): void {
  db.transaction((tx) => {
    const other = tx
      .select({ projectId: vercelLinks.projectId, slug: projects.slug })
      .from(vercelLinks)
      .innerJoin(projects, eq(projects.id, vercelLinks.projectId))
      .where(and(eq(vercelLinks.connectionId, conn.id), eq(vercelLinks.vercelProjectId, vercel.id)))
      .get();
    if (other && other.projectId !== project.id) {
      throw new HttpError(409, "conflict", `${vercel.name} is already linked to ${other.slug}.`);
    }
    const current = tx.select().from(vercelLinks).where(eq(vercelLinks.projectId, project.id)).get();
    if (current && (current.vercelProjectId !== vercel.id || current.connectionId !== conn.id)) {
      tx.delete(vercelLinks).where(eq(vercelLinks.projectId, project.id)).run();
    }
    const link = {
      connectionId: conn.id,
      vercelProjectId: vercel.id,
      vercelProjectName: vercel.name,
    };
    tx.insert(vercelLinks)
      .values({ projectId: project.id, ...link, createdAt: new Date() })
      .onConflictDoUpdate({ target: vercelLinks.projectId, set: link })
      .run();
    for (const target of VERCEL_TARGETS) {
      const env = envs[target];
      const where = and(eq(vercelTargets.projectId, project.id), eq(vercelTargets.target, target));
      const now = tx.select().from(vercelTargets).where(where).get();
      if (!env) {
        if (now) tx.delete(vercelTargets).where(where).run();
      } else if (!now) {
        tx.insert(vercelTargets).values({ projectId: project.id, target, environmentId: env.id }).run();
      } else if (now.environmentId !== env.id) {
        // Keys the old environment sent and the new one lacks are removed by the next sync.
        tx.update(vercelTargets)
          .set({
            environmentId: env.id,
            syncedRevision: -1,
            error: null,
            attempts: 0,
            nextAttemptAt: null,
            skipped: [],
          })
          .where(where)
          .run();
        tx.update(vercelVars)
          .set({ version: 0 })
          .where(and(eq(vercelVars.projectId, project.id), eq(vercelVars.target, target)))
          .run();
      }
    }
    record(tx, {
      action: "vercel.link",
      orgId: conn.orgId,
      projectId: project.id,
      projectSlug: project.slug,
      metadata: {
        vercelProject: vercel.name,
        targets: Object.fromEntries(VERCEL_TARGETS.flatMap((t) => (envs[t] ? [[t, envs[t].slug]] : []))),
      },
    });
  });
}

/**
 * Gives a Vercel project a hush project of the same name and links the two. A hush project that already holds secrets
 * is left alone: a matching name must not be enough to send them anywhere.
 */
export function adopt(
  db: Db,
  conn: Connection,
  vercel: VercelProjectItem,
  record: WriteAudit,
): "added" | "taken" | "linked" {
  const linked = db
    .select({ id: vercelLinks.projectId })
    .from(vercelLinks)
    .where(and(eq(vercelLinks.connectionId, conn.id), eq(vercelLinks.vercelProjectId, vercel.id)))
    .get();
  if (linked) return "linked";
  const slug = slugFromVercelName(vercel.name);
  if (!isValidSlug(slug) || RESERVED_PROJECT_SLUGS.includes(slug)) return "taken";

  let project = db
    .select({ id: projects.id, slug: projects.slug })
    .from(projects)
    .where(and(eq(projects.orgId, conn.orgId), eq(projects.slug, slug), isNull(projects.deletedAt)))
    .get();
  if (project) {
    const used =
      db.select().from(vercelLinks).where(eq(vercelLinks.projectId, project.id)).get() ??
      db.select({ id: secrets.id }).from(secrets).where(eq(secrets.projectId, project.id)).get() ??
      db.select({ id: secretLinks.id }).from(secretLinks).where(eq(secretLinks.projectId, project.id)).get();
    if (used) return "taken";
  } else {
    const made = createProject(
      db,
      { orgId: conn.orgId, slug, name: vercel.name, createdBy: conn.userId ?? "vercel" },
      (tx, created) =>
        record(tx, {
          action: "project.create",
          orgId: conn.orgId,
          projectId: created.project.id,
          projectSlug: slug,
          metadata: { vercelProject: vercel.name },
        }),
    );
    project = { id: made.projectId, slug };
  }
  const envs = db.select().from(environments).where(eq(environments.projectId, project.id)).all();
  const pick = (target: VercelTarget) => {
    const names = DEFAULTS.find((d) => d.target === target)?.envs ?? [];
    return envs.find((e) => names.includes(e.slug)) ?? null;
  };
  setLink(
    db,
    conn,
    project,
    vercel,
    { production: pick("production"), preview: pick("preview"), development: null },
    record,
  );
  return "added";
}
