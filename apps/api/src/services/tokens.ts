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
      parentId: apiTokens.parentId,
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
    parentId: r.parentId,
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
  login?: boolean;
  /** The token that asked for this one. */
  parentId?: string;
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
      login: opts.login,
      parentId: opts.parentId,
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
        parentId: opts.parentId ?? null,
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
 * Revokes a token belonging to `orgId`, and with `withChildren` every token made with it, however far down.
 * Throws 404 if the token does not exist in that org (including cross-org IDs). Idempotent if already revoked.
 */
export function revokeOrgToken(
  db: Db,
  opts: { orgId: string; tokenId: string; withChildren: boolean },
  onTx?: (tx: DbOrTx, info: RevokedTokenInfo) => void,
): void {
  db.transaction((tx) => {
    const now = new Date();
    const queue = [eq(apiTokens.id, opts.tokenId)];
    for (let which = queue.shift(), first = true; which; which = queue.shift(), first = false) {
      const rows = tx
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
        .where(and(which, eq(apiTokens.orgId, opts.orgId)))
        .all();
      if (first && rows.length === 0) throw notFound();
      for (const { revokedAt, ...info } of rows) {
        // Also below a token that signed itself out earlier: its children are still in use.
        if (opts.withChildren) queue.push(eq(apiTokens.parentId, info.id));
        if (revokedAt) continue;
        tx.update(apiTokens).set({ revokedAt: now }).where(eq(apiTokens.id, info.id)).run();
        onTx?.(tx, info);
      }
    }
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
