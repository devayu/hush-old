import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { HttpError } from "../errors";
import { TokenBucketLimiter } from "../middleware/rateLimit";
import type { Alerts } from "../services/alerts";
import { writeAuditRow } from "../services/audit";
import { verifyApiToken } from "./api-token";

export type Principal =
  | { kind: "session"; userId: string; sessionId: string }
  | {
      kind: "token";
      userId: string;
      tokenId: string;
      orgId: string;
      scope: "read" | "write";
      projectId: string | null;
      environmentId: string | null;
      /** Signed in through the browser, see `services/cli-logins.ts`. */
      login: boolean;
      expiresAt: Date | null;
    };

export type SessionVerifier = (c: Context<AppEnv>) => Promise<Principal | null>;

export type AuthenticateOpts = {
  failedTokenLimiter?: TokenBucketLimiter;
  now?: () => number;
  alerts?: Alerts;
};

const AUDIT_THROTTLE_MS = 60_000;

/**
 * `Authorization` present -> token path only, never falls back
 * to the session. Otherwise the session path. Neither -> 401.
 * Failed token auth is rate-limited (30/min per trusted client IP) and writes
 * `token.auth_failed` (org_id "-") at most once per IP per minute.
 */
export function authenticate(db: Db, verifySession: SessionVerifier, opts: AuthenticateOpts = {}) {
  const failedLimiter = opts.failedTokenLimiter ?? new TokenBucketLimiter(30, 60);
  const now = opts.now ?? (() => Date.now());
  const lastFailedAudit = new Map<string, number>();

  const recordTokenAuthFailed = (c: Context<AppEnv>, ipKey: string) => {
    const ts = now();
    if (lastFailedAudit.size > 10_000) {
      for (const [k, prev] of lastFailedAudit) {
        if (ts - prev >= AUDIT_THROTTLE_MS) lastFailedAudit.delete(k);
      }
    }
    const prev = lastFailedAudit.get(ipKey);
    if (prev !== undefined && ts - prev < AUDIT_THROTTLE_MS) return;
    lastFailedAudit.set(ipKey, ts);
    writeAuditRow(db, {
      orgId: "-",
      actorType: "anonymous",
      actorId: null,
      actorName: null,
      action: "token.auth_failed",
      ip: c.get("clientIp") || null,
      userAgent: c.req.header("user-agent") ?? null,
      requestId: c.get("requestId"),
    });
  };

  return createMiddleware<AppEnv>(async (c, next) => {
    const authz = c.req.header("authorization");
    if (authz !== undefined) {
      const ipKey = c.get("clientIp") || "unknown";
      // Verify first: a valid token is never rejected because of other failures from the same IP.
      try {
        const m = /^Bearer\s+(\S+)$/i.exec(authz.trim());
        if (!m?.[1]) throw new HttpError(401, "unauthenticated", "Invalid or expired token.");
        c.set("principal", await verifyApiToken(c, db, m[1], opts.alerts));
      } catch (err) {
        if (err instanceof HttpError && err.status === 401) {
          const res = failedLimiter.consume(ipKey);
          recordTokenAuthFailed(c, ipKey);
          if (!res.allowed) {
            throw new HttpError(429, "rate_limited", "Too many requests.", undefined, res.retryAfterSeconds);
          }
        }
        throw err;
      }
      return next();
    }
    const p = await verifySession(c);
    if (!p) throw new HttpError(401, "unauthenticated", "Sign in to continue.");
    c.set("principal", p);
    return next();
  });
}
