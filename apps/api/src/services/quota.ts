import { LIMITS } from "@hush/shared";
import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { apiTokens, environments, projects, secrets, secretVersions } from "../db/schema";
import { HttpError } from "../errors";

type Tx = Pick<Db, "select">;

const full = (message: string) => new HttpError(400, "validation_failed", message);

export function assertRoomForProject(tx: Tx, orgId: string): void {
  const row = tx
    .select({ n: count() })
    .from(projects)
    .where(and(eq(projects.orgId, orgId), eq(projects.kind, "project"), isNull(projects.deletedAt)))
    .get();
  if ((row?.n ?? 0) >= LIMITS.projectsPerOrg) {
    throw full(`You can have ${LIMITS.projectsPerOrg} projects. Delete one first.`);
  }
}

export function assertRoomForEnvironment(tx: Tx, projectId: string): void {
  const row = tx.select({ n: count() }).from(environments).where(eq(environments.projectId, projectId)).get();
  if ((row?.n ?? 0) >= LIMITS.environmentsPerProject) {
    throw full(`A project can have ${LIMITS.environmentsPerProject} environments. Delete one first.`);
  }
}

export function assertRoomForToken(tx: Tx, orgId: string): void {
  const row = tx
    .select({ n: count() })
    .from(apiTokens)
    .where(and(eq(apiTokens.orgId, orgId), isNull(apiTokens.revokedAt)))
    .get();
  if ((row?.n ?? 0) >= LIMITS.tokensPerOrg) {
    throw full(`You can have ${LIMITS.tokensPerOrg} API tokens. Revoke one first.`);
  }
}

const RECOUNT_MS = 5 * 60_000;
const stored = new WeakMap<Db, Map<string, { bytes: number; at: number }>>();

function countBytes(db: Db, orgId: string): number {
  const envs = db.select({ id: environments.id }).from(environments).where(eq(environments.orgId, orgId));
  const size = (table: typeof secrets | typeof secretVersions) =>
    db
      .select({ n: sql<number>`coalesce(sum(length(${table.ciphertext})), 0)` })
      .from(table)
      .where(inArray(table.environmentId, envs))
      .get()?.n ?? 0;
  return size(secrets) + size(secretVersions);
}

/**
 * Caps what one org stores, old versions included. Counting reads every row, so the total is kept in memory,
 * grown with each write and counted again every five minutes, when freed space shows up.
 */
export function reserveStorage(db: Db, orgId: string, bytes: number, now = Date.now()): void {
  const totals = stored.get(db) ?? new Map<string, { bytes: number; at: number }>();
  stored.set(db, totals);
  let total = totals.get(orgId);
  if (!total || now - total.at >= RECOUNT_MS) {
    for (const [id, t] of totals) if (now - t.at >= RECOUNT_MS) totals.delete(id);
    total = { bytes: countBytes(db, orgId), at: now };
    totals.set(orgId, total);
  }
  if (total.bytes + bytes > LIMITS.storedBytesPerOrg) {
    throw full(`Your secrets and their old versions can take up ${LIMITS.storedBytesPerOrg / 1_048_576} MiB together.`);
  }
  total.bytes += bytes;
}
