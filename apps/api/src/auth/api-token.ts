// Must not import better-auth.
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Context } from "hono";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { apiTokens, users } from "../db/schema";
import { HttpError } from "../errors";
import { newId } from "../ids";
import type { Alerts } from "../services/alerts";
import type { Principal } from "./principal";

const TOKEN_PREFIX = "hush_";
const TOKEN_RE = /^hush_[A-Za-z0-9_-]{43}$/;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** `hush_` + base64url(32 random bytes). */
function generateToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return TOKEN_PREFIX + Buffer.from(bytes).toString("base64url");
}

export type CreatedToken = { token: string; id: string; displayPrefix: string; createdAt: Date };

export function createApiToken(
  db: Pick<Db, "insert">,
  opts: {
    orgId: string;
    userId: string;
    name: string;
    scope: "read" | "write";
    projectId?: string | null;
    environmentId?: string | null;
    expiresAt?: Date | null;
    alerts?: boolean;
    login?: boolean;
    parentId?: string;
  },
): CreatedToken {
  const token = generateToken();
  const id = newId();
  const displayPrefix = token.slice(TOKEN_PREFIX.length, TOKEN_PREFIX.length + 6);
  const createdAt = new Date();
  db.insert(apiTokens)
    .values({
      id,
      orgId: opts.orgId,
      userId: opts.userId,
      name: opts.name,
      tokenHash: hashToken(token),
      displayPrefix,
      scope: opts.scope,
      projectId: opts.projectId ?? null,
      environmentId: opts.environmentId ?? null,
      expiresAt: opts.expiresAt ?? null,
      alerts: opts.alerts ?? true,
      login: opts.login ?? false,
      parentId: opts.parentId ?? null,
      createdAt,
    })
    .run();
  return { token, id, displayPrefix, createdAt };
}

const unauthenticated = () => new HttpError(401, "unauthenticated", "Invalid or expired token.");

export async function verifyApiToken(c: Context<AppEnv>, db: Db, bearer: string, alerts?: Alerts): Promise<Principal> {
  if (!TOKEN_RE.test(bearer)) throw unauthenticated();
  const row = db
    .select({ t: apiTokens, disabledAt: users.disabledAt })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(eq(apiTokens.tokenHash, hashToken(bearer)))
    .get();
  const now = Date.now();
  if (!row || row.t.revokedAt || row.disabledAt || (row.t.expiresAt && row.t.expiresAt.getTime() <= now)) {
    throw unauthenticated();
  }
  const t = row.t;
  alerts?.tokenUsed(c, t);
  if (!t.lastUsedAt || now - t.lastUsedAt.getTime() >= 60_000) {
    db.update(apiTokens)
      .set({ lastUsedAt: new Date(now), lastUsedIp: c.get("clientIp") || null })
      .where(eq(apiTokens.id, t.id))
      .run();
  }
  return {
    kind: "token",
    userId: t.userId,
    tokenId: t.id,
    orgId: t.orgId,
    scope: t.scope,
    projectId: t.projectId,
    environmentId: t.environmentId,
    login: t.login,
    expiresAt: t.expiresAt,
  };
}
