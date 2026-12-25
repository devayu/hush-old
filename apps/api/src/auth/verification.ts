import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { verification } from "../db/schema";
import { newId } from "../ids";

/** Keeps a short-lived value. There is one per identifier: a new one replaces the last. */
export function keepVerification(db: Db, identifier: string, value: string, ttlMs: number): void {
  const now = new Date();
  db.transaction((tx) => {
    tx.delete(verification).where(eq(verification.identifier, identifier)).run();
    tx.insert(verification)
      .values({
        id: newId(),
        identifier,
        value,
        expiresAt: new Date(now.getTime() + ttlMs),
        createdAt: now,
        updatedAt: now,
      })
      .run();
  });
}
