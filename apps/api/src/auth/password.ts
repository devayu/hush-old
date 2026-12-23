import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { account } from "../db/schema";
import { HttpError } from "../errors";
import { TokenBucketLimiter } from "../middleware/rateLimit";
import type { Auth } from "./better-auth";

export type ConfirmPassword = (userId: string, password: string | undefined) => Promise<void>;

/**
 * Asks a signed-in user for their password again before a step that outlives the session.
 * 5 attempts per minute per user, counted before the check so parallel guesses cannot slip through.
 */
export function createConfirmPassword(db: Db, auth: Auth): ConfirmPassword {
  const limiter = new TokenBucketLimiter(5, 60);
  return async (userId, password) => {
    if (!password) {
      throw new HttpError(400, "validation_failed", "Enter your password.", [
        { path: "password", message: "Enter your password." },
      ]);
    }
    const slot = limiter.consume(userId);
    if (!slot.allowed) {
      throw new HttpError(429, "rate_limited", "Too many requests.", undefined, slot.retryAfterSeconds);
    }
    const row = db
      .select({ hash: account.password })
      .from(account)
      .where(and(eq(account.userId, userId), eq(account.providerId, "credential")))
      .get();
    const ctx = await auth.$context;
    if (!row?.hash || !(await ctx.password.verify({ hash: row.hash, password }))) {
      throw new HttpError(403, "invalid_password", "Password is incorrect.");
    }
  };
}
