import type {
  MatrixCell,
  MatrixKeyRow,
  MatrixResponse,
  ProjectListItem,
  SecretMetaItem,
  SecretsListResponse,
} from "@quickie/shared";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { Principal } from "../auth/principal";
import type { Db } from "../db/client";
import { environments, projects, secrets } from "../db/schema";

function compareKey(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Projects list stats (PLAN E):
 * - Q1 per env: SELECT environment_id, COUNT(*) FROM secrets WHERE org_id = ? GROUP BY environment_id
 * - Q2 per project: SELECT project_id, COUNT(DISTINCT key) FROM secrets WHERE org_id = ? GROUP BY project_id
 * Both read only columns in `secrets_stats_idx (org_id, project_id, environment_id, key)`.
 * Never touches ciphertext or decrypts.
 */
export function listProjectsWithStats(db: Db, orgId: string, onlyProjectId: string | null): ProjectListItem[] {
  const projectRows = db
    .select()
    .from(projects)
    .where(
      onlyProjectId
        ? and(eq(projects.orgId, orgId), eq(projects.id, onlyProjectId), isNull(projects.deletedAt))
        : and(eq(projects.orgId, orgId), isNull(projects.deletedAt)),
    )
    .orderBy(desc(projects.secretsUpdatedAt), desc(projects.id))
    .all();

  if (projectRows.length === 0) return [];

  const envRows = db
    .select()
    .from(environments)
    .where(
      onlyProjectId
        ? and(eq(environments.orgId, orgId), eq(environments.projectId, onlyProjectId))
        : eq(environments.orgId, orgId),
    )
    .orderBy(asc(environments.position), asc(environments.slug))
    .all();

  // Q1: per-environment secret count (covering index: secrets_stats_idx)
  const q1Rows = db
    .select({
      environmentId: secrets.environmentId,
      count: sql<number>`count(*)`,
    })
    .from(secrets)
    .where(eq(secrets.orgId, orgId))
    .groupBy(secrets.environmentId)
    .all();

  // Q2: per-project distinct key count (union across environments; covering index: secrets_stats_idx)
  const q2Rows = db
    .select({
      projectId: secrets.projectId,
      count: sql<number>`count(distinct ${secrets.key})`,
    })
    .from(secrets)
    .where(eq(secrets.orgId, orgId))
    .groupBy(secrets.projectId)
    .all();

  const envCountMap = new Map<string, number>();
  for (const r of q1Rows) envCountMap.set(r.environmentId, Number(r.count));

  const projectUnionMap = new Map<string, number>();
  for (const r of q2Rows) projectUnionMap.set(r.projectId, Number(r.count));

  const envsByProject = new Map<string, (typeof environments.$inferSelect)[]>();
  for (const e of envRows) {
    const list = envsByProject.get(e.projectId);
    if (list) list.push(e);
    else envsByProject.set(e.projectId, [e]);
  }

  return projectRows.map((p) => {
    const secretCount = projectUnionMap.get(p.id) ?? 0;
    const envs = (envsByProject.get(p.id) ?? []).map((e) => {
      const eSecretCount = envCountMap.get(e.id) ?? 0;
      const eMissingCount = Math.max(0, secretCount - eSecretCount);
      return {
        slug: e.slug,
        name: e.name,
        position: e.position,
        secretCount: eSecretCount,
        missingCount: eMissingCount,
      };
    });
    const missingCount = envs.reduce((sum, e) => sum + e.missingCount, 0);
    return {
      id: p.id,
      slug: p.slug,
      name: p.name,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.secretsUpdatedAt.toISOString(),
      envCount: envs.length,
      secretCount,
      missingCount,
      envs,
    };
  });
}

/**
 * Per-project comparison matrix (PLAN E):
 * One metadata-only query using the `(org_id, project_id)` prefix of `secrets_stats_idx`.
 * Never selects ciphertext or decrypts.
 */
export function getProjectMatrix(db: Db, orgId: string, projectId: string): MatrixResponse {
  const envRows = db
    .select({
      id: environments.id,
      slug: environments.slug,
      name: environments.name,
      position: environments.position,
      revision: environments.revision,
    })
    .from(environments)
    .where(and(eq(environments.orgId, orgId), eq(environments.projectId, projectId)))
    .orderBy(asc(environments.position), asc(environments.slug))
    .all();

  const secretRows = db
    .select({
      environmentId: secrets.environmentId,
      key: secrets.key,
      version: secrets.version,
      updatedAt: secrets.updatedAt,
      updatedByType: secrets.updatedByType,
      updatedById: secrets.updatedById,
      updatedByName: secrets.updatedByName,
    })
    .from(secrets)
    .where(and(eq(secrets.orgId, orgId), eq(secrets.projectId, projectId)))
    .all();

  const envSlugById = new Map<string, string>();
  const missingByEnv: Record<string, string[]> = {};
  for (const e of envRows) {
    envSlugById.set(e.id, e.slug);
    missingByEnv[e.slug] = [];
  }

  const cellsByKey = new Map<string, Map<string, MatrixCell>>();
  for (const r of secretRows) {
    const envSlug = envSlugById.get(r.environmentId);
    if (!envSlug) continue;
    let map = cellsByKey.get(r.key);
    if (!map) {
      map = new Map();
      cellsByKey.set(r.key, map);
    }
    map.set(envSlug, {
      version: r.version,
      updatedAt: r.updatedAt.toISOString(),
      updatedBy: {
        type: r.updatedByType,
        id: r.updatedById,
        name: r.updatedByName,
      },
    });
  }

  const sortedKeys = [...cellsByKey.keys()].sort(compareKey);
  const keys: MatrixKeyRow[] = sortedKeys.map((key) => {
    const keyCells = cellsByKey.get(key);
    const cells: Record<string, MatrixCell | null> = {};
    const missingIn: string[] = [];
    for (const e of envRows) {
      const cell = keyCells?.get(e.slug) ?? null;
      cells[e.slug] = cell;
      if (cell === null) {
        missingIn.push(e.slug);
        missingByEnv[e.slug]?.push(key);
      }
    }
    return { key, cells, missingIn };
  });

  return {
    environments: envRows.map((e) => ({
      slug: e.slug,
      name: e.name,
      position: e.position,
      revision: e.revision,
    })),
    keys,
    missingByEnv,
  };
}

/**
 * List secrets for one environment plus union-based `missing` keys (PLAN E).
 * Uses the same single metadata-only query on `secrets_stats_idx`. Never decrypts.
 * The principal decides `missing`: an environment-restricted token gets `[]`, so it
 * never learns key names from environments it cannot list.
 */
export function listEnvironmentSecrets(
  db: Db,
  principal: Principal,
  orgId: string,
  projectId: string,
  environmentId: string,
  revision: number,
): SecretsListResponse {
  const rows = db
    .select({
      environmentId: secrets.environmentId,
      key: secrets.key,
      version: secrets.version,
      updatedAt: secrets.updatedAt,
      updatedByType: secrets.updatedByType,
      updatedById: secrets.updatedById,
      updatedByName: secrets.updatedByName,
    })
    .from(secrets)
    .where(and(eq(secrets.orgId, orgId), eq(secrets.projectId, projectId)))
    .all();

  const envSecrets: SecretMetaItem[] = [];
  const envKeys = new Set<string>();
  const allKeys = new Set<string>();

  for (const r of rows) {
    allKeys.add(r.key);
    if (r.environmentId === environmentId) {
      envKeys.add(r.key);
      envSecrets.push({
        key: r.key,
        version: r.version,
        updatedAt: r.updatedAt.toISOString(),
        updatedBy: {
          type: r.updatedByType,
          id: r.updatedById,
          name: r.updatedByName,
        },
      });
    }
  }

  envSecrets.sort((a, b) => compareKey(a.key, b.key));
  const missing: string[] = [];
  const envRestricted = principal.kind === "token" && principal.environmentId !== null;
  if (!envRestricted) {
    for (const k of allKeys) {
      if (!envKeys.has(k)) missing.push(k);
    }
  }
  missing.sort(compareKey);

  return { revision, secrets: envSecrets, missing };
}
