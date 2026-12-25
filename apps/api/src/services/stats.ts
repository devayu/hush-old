import type {
  MatrixCell,
  MatrixKeyRow,
  MatrixResponse,
  ProjectListItem,
  SecretMetaItem,
  SecretsListResponse,
} from "@hush/shared";
import { and, asc, count, countDistinct, desc, eq, isNull } from "drizzle-orm";
import { unionAll } from "drizzle-orm/sqlite-core";
import type { Principal } from "../auth/principal";
import type { Db } from "../db/client";
import { environments, projects, secretLinks, secrets } from "../db/schema";

function compareKey(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Projects with their key counts, for the overview. Reads names only: never touches ciphertext or decrypts. */
export function listProjectsWithStats(db: Db, orgId: string, onlyProjectId: string | null): ProjectListItem[] {
  const projectRows = db
    .select()
    .from(projects)
    .where(
      onlyProjectId
        ? and(eq(projects.orgId, orgId), eq(projects.id, onlyProjectId), isNull(projects.deletedAt))
        : and(eq(projects.orgId, orgId), eq(projects.kind, "project"), isNull(projects.deletedAt)),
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

  // One small row for each key that is set, linked keys included. Both halves stay inside a covering index.
  const names = (table: typeof secrets | typeof secretLinks) =>
    db
      .select({ projectId: table.projectId, environmentId: table.environmentId, key: table.key })
      .from(table)
      .where(eq(table.orgId, orgId));
  const present = unionAll(names(secrets), names(secretLinks)).as("present");
  const envCountMap = new Map(
    db
      .select({ id: present.environmentId, n: count() })
      .from(present)
      .groupBy(present.environmentId)
      .all()
      .map((r) => [r.id, r.n]),
  );
  const projectUnionMap = new Map(
    db
      .select({ id: present.projectId, n: countDistinct(present.key) })
      .from(present)
      .groupBy(present.projectId)
      .all()
      .map((r) => [r.id, r.n]),
  );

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

type KeyRow = { environmentId: string; key: string; cell: MatrixCell };

/** Every key of a project with who set it and when. A linked key shows the later of its value and its link. */
function keysOfProject(db: Db, orgId: string, projectId: string): KeyRow[] {
  const meta = {
    version: secrets.version,
    updatedAt: secrets.updatedAt,
    type: secrets.updatedByType,
    id: secrets.updatedById,
    name: secrets.updatedByName,
  };
  const own = db
    .select({ environmentId: secrets.environmentId, key: secrets.key, ...meta })
    .from(secrets)
    .where(and(eq(secrets.orgId, orgId), eq(secrets.projectId, projectId)))
    .all()
    .map(
      (r): KeyRow => ({
        environmentId: r.environmentId,
        key: r.key,
        cell: {
          version: r.version,
          updatedAt: r.updatedAt.toISOString(),
          updatedBy: { type: r.type, id: r.id, name: r.name },
        },
      }),
    );
  const linked = db
    .select({ link: secretLinks, source: secrets.key, env: environments.slug, ...meta })
    .from(secretLinks)
    .innerJoin(secrets, eq(secrets.id, secretLinks.sourceSecretId))
    .innerJoin(environments, eq(environments.id, secrets.environmentId))
    .where(and(eq(secretLinks.orgId, orgId), eq(secretLinks.projectId, projectId)))
    .all()
    .map(({ link, ...r }): KeyRow => {
      const newer = link.createdAt > r.updatedAt;
      return {
        environmentId: link.environmentId,
        key: link.key,
        cell: {
          version: r.version,
          updatedAt: (newer ? link.createdAt : r.updatedAt).toISOString(),
          updatedBy: newer
            ? { type: link.createdByType, id: link.createdById, name: link.createdByName }
            : { type: r.type, id: r.id, name: r.name },
          shared: { key: r.source, env: r.env },
        },
      };
    });
  return [...own, ...linked];
}

/** Per-project comparison matrix. Never selects ciphertext or decrypts. */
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

  const secretRows = keysOfProject(db, orgId, projectId);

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
    map.set(envSlug, r.cell);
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
 * List secrets for one environment plus union-based `missing` keys.
 * Never decrypts.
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
  const rows = keysOfProject(db, orgId, projectId);

  const envSecrets: SecretMetaItem[] = [];
  const envKeys = new Set<string>();
  const allKeys = new Set<string>();

  for (const r of rows) {
    allKeys.add(r.key);
    if (r.environmentId === environmentId) {
      envKeys.add(r.key);
      envSecrets.push({ key: r.key, ...r.cell });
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
