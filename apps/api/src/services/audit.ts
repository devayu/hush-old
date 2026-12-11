import { AUDIT_ACTIONS, type AuditAction } from "@quickie/shared";
import { asc, eq } from "drizzle-orm";
import type { Context } from "hono";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { apiTokens, auditLog, orgMembers, users } from "../db/schema";
import { newId } from "../ids";

export type AuditActorType = "user" | "token" | "system" | "anonymous";

export type AuditRowInput = {
  orgId: string;
  actorType: AuditActorType;
  actorId?: string | null;
  actorName?: string | null;
  actorTokenPrefix?: string | null;
  action: AuditAction;
  projectId?: string | null;
  environmentId?: string | null;
  projectSlug?: string | null;
  environmentSlug?: string | null;
  secretKey?: string | null;
  target?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
  /** Never put values, tokens, passwords, cookies or ciphertext here. */
  metadata?: Record<string, unknown> | null;
  createdAt?: Date;
};

type AuditFields = {
  orgId: string;
  projectId?: string | null;
  environmentId?: string | null;
  projectSlug?: string | null;
  environmentSlug?: string | null;
  secretKey?: string | null;
  target?: string | null;
  /** Never put values, tokens, passwords, cookies or ciphertext here. */
  metadata?: Record<string, unknown> | null;
};

export type DbOrTx = Pick<Db, "select" | "insert">;

/** Lowest-level audit writer used by request handlers, Better Auth hooks, and admin commands. */
export function writeAuditRow(db: DbOrTx, row: AuditRowInput): void {
  db.insert(auditLog)
    .values({
      id: newId(),
      orgId: row.orgId,
      actorType: row.actorType,
      actorId: row.actorId ?? null,
      actorName: row.actorName ?? null,
      actorTokenPrefix: row.actorTokenPrefix ?? null,
      action: row.action,
      actionGroup: AUDIT_ACTIONS[row.action],
      projectId: row.projectId ?? null,
      environmentId: row.environmentId ?? null,
      projectSlug: row.projectSlug ?? null,
      environmentSlug: row.environmentSlug ?? null,
      secretKey: row.secretKey ?? null,
      target: row.target ?? null,
      ip: row.ip ?? null,
      userAgent: row.userAgent ?? null,
      requestId: row.requestId ?? null,
      metadata: row.metadata ? JSON.stringify(row.metadata) : null,
      createdAt: row.createdAt ?? new Date(),
    })
    .run();
}

/** First org a user belongs to (for org-scoped auth/admin audit rows), or `"-"`. */
export function primaryOrgIdForUser(db: DbOrTx, userId: string): string {
  const row = db
    .select({ orgId: orgMembers.orgId })
    .from(orgMembers)
    .where(eq(orgMembers.userId, userId))
    .orderBy(asc(orgMembers.createdAt))
    .get();
  return row?.orgId ?? "-";
}

/** Writes one audit row for the current request principal. */
export function audit(db: DbOrTx, c: Context<AppEnv>, action: AuditAction, f: AuditFields): void {
  const p = c.get("principal");
  let actorName: string | null = null;
  let actorTokenPrefix: string | null = null;
  if (p.kind === "token") {
    const t = db
      .select({ name: apiTokens.name, prefix: apiTokens.displayPrefix })
      .from(apiTokens)
      .where(eq(apiTokens.id, p.tokenId))
      .get();
    actorName = t?.name ?? null;
    actorTokenPrefix = t ? `qkt_${t.prefix}` : null;
  } else {
    actorName = db.select({ email: users.email }).from(users).where(eq(users.id, p.userId)).get()?.email ?? null;
  }
  writeAuditRow(db, {
    orgId: f.orgId,
    actorType: p.kind === "token" ? "token" : "user",
    actorId: p.kind === "token" ? p.tokenId : p.userId,
    actorName,
    actorTokenPrefix,
    action,
    projectId: f.projectId,
    environmentId: f.environmentId,
    projectSlug: f.projectSlug,
    environmentSlug: f.environmentSlug,
    secretKey: f.secretKey,
    target: f.target,
    ip: c.get("clientIp") || null,
    userAgent: c.req.header("user-agent") ?? null,
    requestId: c.get("requestId"),
    metadata: f.metadata,
  });
}
