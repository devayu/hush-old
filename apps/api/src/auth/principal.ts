import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { HttpError } from "../errors";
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
    };

export type SessionVerifier = (c: Context<AppEnv>) => Promise<Principal | null>;

/**
 * C4/C6 step 4. `Authorization` present -> token path only, never falls back
 * to the session. Otherwise the session path. Neither -> 401.
 */
export function authenticate(db: Db, verifySession: SessionVerifier) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const authz = c.req.header("authorization");
    if (authz !== undefined) {
      const m = /^Bearer\s+(\S+)$/i.exec(authz.trim());
      if (!m?.[1]) throw new HttpError(401, "unauthenticated", "Invalid or expired token.");
      c.set("principal", await verifyApiToken(c, db, m[1]));
      return next();
    }
    const p = await verifySession(c);
    if (!p) throw new HttpError(401, "unauthenticated", "Sign in to continue.");
    c.set("principal", p);
    return next();
  });
}
