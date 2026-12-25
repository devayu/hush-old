import {
  AUDIT_ACTIONS,
  type AuditAction,
  type AuditActorType,
  type AuditEvent,
  type AuditGroup,
  type AuditListResponse,
} from "@hush/shared";
import { and, asc, desc, eq, lt } from "drizzle-orm";
import type { Context } from "hono";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { apiTokens, auditLog, auditSharedKeys, orgMembers, users } from "../db/schema";
import { newId } from "../ids";
import type { SharedRead } from "./shared-keys";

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
  /** The shared keys whose values this read handed out. */
  shared?: SharedRead[];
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
  shared?: SharedRead[];
};

export type DbOrTx = Pick<Db, "select" | "insert">;

/** Cap for caller-supplied audit strings (`target`, `userAgent`), in Unicode code points. */
const AUDIT_TEXT_MAX = 255;

/** First `max` code points of `s`; never splits a surrogate pair. */
export function boundText(s: string | null | undefined, max = AUDIT_TEXT_MAX): string | null {
  if (s === null || s === undefined) return null;
  if (s.length <= max) return s;
  let out = "";
  let n = 0;
  for (const ch of s) {
    if (n === max) break;
    out += ch;
    n++;
  }
  return out;
}

const METADATA_MAX = 4096;
const NAMES_KEPT = 10;

/** Rows are never deleted and do not count towards a quota, so a long list of names becomes a few and a count. */
function boundMetadata(metadata: Record<string, unknown>): string {
  const full = JSON.stringify(metadata);
  if (full.length <= METADATA_MAX) return full;
  const short = Object.entries(metadata).flatMap(([k, v]) =>
    Array.isArray(v) && v.length > NAMES_KEPT
      ? [
          [k, v.slice(0, NAMES_KEPT)],
          [`${k}Count`, v.length],
        ]
      : [[k, v]],
  );
  return JSON.stringify(Object.fromEntries(short));
}

/**
 * Lowest-level audit writer used by request handlers, Better Auth hooks, and admin commands.
 * `target` and `userAgent` can come from unauthenticated requests, so both are bounded here.
 */
export function writeAuditRow(db: DbOrTx, row: AuditRowInput): void {
  const id = newId();
  db.insert(auditLog)
    .values({
      id,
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
      target: boundText(row.target),
      ip: row.ip ?? null,
      userAgent: boundText(row.userAgent),
      requestId: row.requestId ?? null,
      metadata: row.metadata ? boundMetadata(row.metadata) : null,
      createdAt: row.createdAt ?? new Date(),
    })
    .run();
  if (row.shared?.length)
    db.insert(auditSharedKeys)
      .values(row.shared.map((r) => ({ auditId: id, ...r })))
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
    actorTokenPrefix = t ? `hush_${t.prefix}` : null;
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
    shared: f.shared,
  });
}

function parseMetadata(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

type AuditListQuery = {
  orgId: string;
  group?: AuditGroup;
  project?: string;
  cursor?: string;
  limit?: number;
};

/**
 * Lists org audit events ordered by `id DESC` with optional `group`, `project`
 * and `cursor` (`id < cursor`) filters. Uses `(org_id, action_group, id DESC)`.
 */
export function listAuditEvents(db: Db, q: AuditListQuery): AuditListResponse {
  const limit = q.limit ?? 50;
  const conditions = [eq(auditLog.orgId, q.orgId)];
  if (q.group) conditions.push(eq(auditLog.actionGroup, q.group));
  if (q.project) conditions.push(eq(auditLog.projectSlug, q.project));
  if (q.cursor) conditions.push(lt(auditLog.id, q.cursor));

  const rows = db
    .select()
    .from(auditLog)
    .where(and(...conditions))
    .orderBy(desc(auditLog.id))
    .limit(limit + 1)
    .all();

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const events: AuditEvent[] = page.map((r) => ({
    id: r.id,
    at: r.createdAt.toISOString(),
    actorType: r.actorType,
    actorName: r.actorName ?? null,
    actorTokenPrefix: r.actorTokenPrefix ?? null,
    action: r.action as AuditAction,
    group: r.actionGroup as AuditGroup,
    projectSlug: r.projectSlug ?? null,
    environmentSlug: r.environmentSlug ?? null,
    secretKey: r.secretKey ?? null,
    ip: r.ip ?? null,
    userAgent: r.userAgent ?? null,
    requestId: r.requestId ?? null,
    metadata: parseMetadata(r.metadata),
  }));

  return {
    events,
    nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
  };
}
