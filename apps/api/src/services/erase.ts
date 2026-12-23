import { and, eq, inArray, isNotNull, like, lt, ne, or } from "drizzle-orm";
import type { Db } from "../db/client";
import { auditLog, orgMembers, orgs, projects, users, verification } from "../db/schema";
import { HttpError } from "../errors";
import type { Logger } from "../log";
import { writeAuditRow } from "./audit";

const DELETED_PROJECT_DAYS = 30;
const DAY_MS = 86_400_000;

/** Deleted rows are zeroed in the database (`secure_delete`). This clears the copies still in the write-ahead log. */
const clearJournal = (db: Db) => db.$client.exec("PRAGMA wal_checkpoint(TRUNCATE);");

/**
 * Deletes a user and every org only they belong to: projects, secrets, old versions, tokens, passkeys, sessions
 * and the audit log. What remains is one row saying that a user id was deleted. Backups follow within 14 days.
 */
export function eraseAccount(db: Db, userId: string, by: "user" | "admin"): { email: string } {
  const erased = db.transaction((tx) => {
    const user = tx.select({ email: users.email }).from(users).where(eq(users.id, userId)).get();
    if (!user) throw new HttpError(404, "not_found", "Not found.");

    const memberships = tx.select().from(orgMembers).where(eq(orgMembers.userId, userId)).all();
    const alone: string[] = [];
    for (const { orgId, role } of memberships) {
      const others = tx
        .select({ role: orgMembers.role })
        .from(orgMembers)
        .where(and(eq(orgMembers.orgId, orgId), ne(orgMembers.userId, userId)))
        .all();
      if (others.length === 0) alone.push(orgId);
      else if (role === "owner" && !others.some((o) => o.role === "owner")) {
        throw new HttpError(409, "conflict", "You are the only owner of an organization with other people in it.");
      }
    }
    if (alone.length > 0) {
      tx.delete(projects).where(inArray(projects.orgId, alone)).run();
      tx.delete(orgs).where(inArray(orgs.id, alone)).run();
      // Allowed only now that the orgs are gone. See drizzle/0005.
      tx.delete(auditLog).where(inArray(auditLog.orgId, alone)).run();
    }
    tx.delete(verification)
      .where(
        or(
          eq(verification.value, userId),
          like(verification.identifier, `%${userId}%`),
          // Better Auth names emailed codes `<purpose>-otp-<email>`.
          inArray(
            verification.identifier,
            ["email-verification", "forget-password", "sign-in"].map((p) => `${p}-otp-${user.email}`),
          ),
        ),
      )
      .run();
    tx.delete(users).where(eq(users.id, userId)).run();
    writeAuditRow(tx, { orgId: "-", actorType: "system", actorName: by, action: "user.delete", target: userId });
    return user;
  });
  clearJournal(db);
  return erased;
}

/** Projects are only hidden when they are deleted, so a mistake can be undone by hand for a while. */
export function eraseOldProjects(db: Db, now = Date.now()): number {
  const gone = db
    .delete(projects)
    .where(and(isNotNull(projects.deletedAt), lt(projects.deletedAt, new Date(now - DELETED_PROJECT_DAYS * DAY_MS))))
    .returning({ id: projects.id })
    .all().length;
  if (gone > 0) clearJournal(db);
  return gone;
}

export function scheduleErasure(db: Db, log: Logger) {
  const run = () => {
    try {
      const projects = eraseOldProjects(db);
      if (projects > 0) log.info("projects_erased", { projects });
    } catch {
      log.error("erase_failed");
    }
  };
  run();
  setInterval(run, DAY_MS).unref();
}
