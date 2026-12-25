import { and, eq, isNull } from "drizzle-orm";
import { removePasskeys } from "../auth/passkeys";
import type { Db } from "../db/client";
import { account, vercelConnections } from "../db/schema";
import { revokeUserTokens } from "./tokens";

/**
 * A password reset is how a taken-over account is recovered, so everything else that lets someone in or carries
 * secrets out goes with it: API tokens, passkeys, the GitHub sign-in, and Vercel until the owner connects it again.
 */
export function removeOtherAccess(db: Pick<Db, "transaction">, userId: string, opts: { keepTokens?: boolean } = {}) {
  return db.transaction((tx) => ({
    tokensRevoked: opts.keepTokens ? 0 : revokeUserTokens(tx, userId),
    passkeysRemoved: removePasskeys(tx, userId),
    githubRemoved: tx
      .delete(account)
      .where(and(eq(account.userId, userId), eq(account.providerId, "github")))
      .returning({ id: account.id })
      .all().length,
    vercelPaused: tx
      .update(vercelConnections)
      .set({ brokenAt: new Date() })
      .where(and(eq(vercelConnections.userId, userId), isNull(vercelConnections.brokenAt)))
      .returning({ id: vercelConnections.id })
      .all().length,
  }));
}
