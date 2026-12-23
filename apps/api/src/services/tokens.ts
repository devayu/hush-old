import type { TokenCreateResponse, TokenMeta } from "@hush/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import { type CreatedToken, createApiToken } from "../auth/api-token";
import type { Db } from "../db/client";
import { apiTokens, environments, projects } from "../db/schema";
import { notFound } from "../errors";
import type { DbOrTx } from "./audit";
import { assertRoomForToken } from "./quota";

/** Lists every token in `orgId` (newest first). Never returns the plaintext token or its hash. */
export function listOrgTokens(db: Db, orgId: string): TokenMeta[] {
  const rows = db
    .select({
      id: apiTokens.id,
      name: apiTokens.name,
      displayPrefix: apiTokens.displayPrefix,
      scope: apiTokens.scope,
      projectSlug: projects.slug,
      envSlug: environments.slug,
      expiresAt: apiTokens.expiresAt,
      lastUsedAt: apiTokens.lastUsedAt,
      lastUsedIp: apiTokens.lastUsedIp,
      createdAt: apiTokens.createdAt,
      revokedAt: apiTokens.revokedAt,
      alerts: apiTokens.alerts,
    })
    .from(apiTokens)
    .leftJoin(projects, eq(projects.id, apiTokens.projectId))
    .leftJoin(environments, eq(environments.id, apiTokens.environmentId))
    .where(eq(apiTokens.orgId, orgId))
    .orderBy(desc(apiTokens.id))
    .all();

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    displayPrefix: r.displayPrefix,
    scope: r.scope,
    projectSlug: r.projectSlug ?? null,
    envSlug: r.envSlug ?? null,
    expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
    lastUsedAt: r.lastUsedAt ? r.lastUsedAt.toISOString() : null,
    lastUsedIp: r.lastUsedIp ?? null,
    createdAt: r.createdAt.toISOString(),
    revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
    alerts: r.alerts,
  }));
}

export type MintTokenOpts = {
  orgId: string;
  userId: string;
  name: string;
  scope: "read" | "write";
  projectId: string | null;
  projectSlug: string | null;
  environmentId: string | null;
  envSlug: string | null;
  expiresAt: Date | null;
  alerts: boolean;
};

/** Creates an API token inside a transaction, persisting only its sha256 hash and returning plaintext once. */
export function mintOrgToken(
  db: Db,
  opts: MintTokenOpts,
  onTx?: (tx: DbOrTx, created: CreatedToken) => void,
): TokenCreateResponse {
  return db.transaction((tx) => {
    assertRoomForToken(tx, opts.orgId);
    const created = createApiToken(tx, {
      orgId: opts.orgId,
      userId: opts.userId,
      name: opts.name,
      scope: opts.scope,
      projectId: opts.projectId,
      environmentId: opts.environmentId,
      expiresAt: opts.expiresAt,
      alerts: opts.alerts,
    });
    onTx?.(tx, created);
    return {
      token: created.token,
      meta: {
        id: created.id,
        name: opts.name,
        displayPrefix: created.displayPrefix,
        scope: opts.scope,
        projectSlug: opts.projectSlug,
        envSlug: opts.envSlug,
        expiresAt: opts.expiresAt ? opts.expiresAt.toISOString() : null,
        lastUsedAt: null,
        lastUsedIp: null,
        createdAt: created.createdAt.toISOString(),
        revokedAt: null,
        alerts: opts.alerts,
      },
    };
  });
}

export type RevokedTokenInfo = {
  id: string;
  orgId: string;
  name: string;
  projectId: string | null;
  environmentId: string | null;
  projectSlug: string | null;
  envSlug: string | null;
};

/**
 * Revokes a token belonging to `orgId`. Throws 404 if the token does not exist
 * in that org (including cross-org IDs). Idempotent if already revoked.
 */
export function revokeOrgToken(
  db: Db,
  opts: { orgId: string; tokenId: string },
  onTx?: (tx: DbOrTx, info: RevokedTokenInfo) => void,
): void {
  db.transaction((tx) => {
    const row = tx
      .select({
        id: apiTokens.id,
        orgId: apiTokens.orgId,
        name: apiTokens.name,
        projectId: apiTokens.projectId,
        environmentId: apiTokens.environmentId,
        revokedAt: apiTokens.revokedAt,
        projectSlug: projects.slug,
        envSlug: environments.slug,
      })
      .from(apiTokens)
      .leftJoin(projects, eq(projects.id, apiTokens.projectId))
      .leftJoin(environments, eq(environments.id, apiTokens.environmentId))
      .where(and(eq(apiTokens.id, opts.tokenId), eq(apiTokens.orgId, opts.orgId)))
      .get();
    if (!row) throw notFound();
    if (row.revokedAt) return;

    const now = new Date();
    tx.update(apiTokens)
      .set({ revokedAt: now })
      .where(and(eq(apiTokens.id, row.id), eq(apiTokens.orgId, opts.orgId), isNull(apiTokens.revokedAt)))
      .run();

    onTx?.(tx, {
      id: row.id,
      orgId: row.orgId,
      name: row.name,
      projectId: row.projectId,
      environmentId: row.environmentId,
      projectSlug: row.projectSlug ?? null,
      envSlug: row.envSlug ?? null,
    });
  });
}

/** Revokes every active token owned by `userId`, in all orgs. Returns how many were revoked. */
export function revokeUserTokens(
  db: Pick<Db, "transaction">,
  userId: string,
  onTx?: (tx: DbOrTx, info: RevokedTokenInfo) => void,
): number {
  return db.transaction((tx) => {
    const rows = tx
      .select({
        id: apiTokens.id,
        orgId: apiTokens.orgId,
        name: apiTokens.name,
        projectId: apiTokens.projectId,
        environmentId: apiTokens.environmentId,
        projectSlug: projects.slug,
        envSlug: environments.slug,
      })
      .from(apiTokens)
      .leftJoin(projects, eq(projects.id, apiTokens.projectId))
      .leftJoin(environments, eq(environments.id, apiTokens.environmentId))
      .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
      .all();
    tx.update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
      .run();
    for (const row of rows) onTx?.(tx, row);
    return rows.length;
  });
}
