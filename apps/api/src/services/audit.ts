import { AUDIT_ACTIONS, type AuditAction } from "@quickie/shared";
import { eq } from "drizzle-orm";
import type { Context } from "hono";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { apiTokens, auditLog, users } from "../db/schema";
import { newId } from "../ids";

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

type DbOrTx = Pick<Db, "select" | "insert">;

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
  db.insert(auditLog)
    .values({
      id: newId(),
      orgId: f.orgId,
      actorType: p.kind === "token" ? "token" : "user",
      actorId: p.kind === "token" ? p.tokenId : p.userId,
      actorName,
      actorTokenPrefix,
      action,
      actionGroup: AUDIT_ACTIONS[action],
      projectId: f.projectId ?? null,
      environmentId: f.environmentId ?? null,
      projectSlug: f.projectSlug ?? null,
      environmentSlug: f.environmentSlug ?? null,
      secretKey: f.secretKey ?? null,
      target: f.target ?? null,
      ip: c.get("clientIp") || null,
      userAgent: c.req.header("user-agent") ?? null,
      requestId: c.get("requestId"),
      metadata: f.metadata ? JSON.stringify(f.metadata) : null,
      createdAt: new Date(),
    })
    .run();
}
