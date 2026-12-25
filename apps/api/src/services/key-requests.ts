import { createHash, randomBytes } from "node:crypto";
import { type KeyRequestItem, LIMITS } from "@hush/shared";
import { and, asc, count, eq, gt, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { environments, keyRequests, orgMembers, orgs, projects, users } from "../db/schema";
import { HttpError } from "../errors";
import { newId } from "../ids";
import { liveSecrets } from "./shared-keys";

/**
 * Links that ask someone without an account for keys. A link can only add the keys it names, once, for a week. It
 * never shows what is stored and never replaces a value. hush keeps a hash of the secret in the address, and the
 * address carries it after `#`, so no server on the way logs it.
 */

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Reader = Pick<Db, "select" | "selectDistinct">;
type EnvRef = { orgId: string; projectId: string; environmentId: string };

const DAY_MS = 86_400_000;
const LINK_DAYS = 7;
/** With this many reports in 30 days, someone can't make links for now. */
const REPORTS = 2;

const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");
const refuse = (message: string) => new HttpError(400, "validation_failed", message);

/** The same answer for a link that was used, cancelled, reported, is too old or never existed. */
const gone = () => new HttpError(404, "not_found", "This link doesn't work any more.");

const works = (now: number) => and(eq(keyRequests.status, "open"), gt(keyRequests.expiresAt, new Date(now)));

/** The names that an environment doesn't have yet. */
const stillMissing = (db: Reader, ref: EnvRef, keys: string[]) => {
  const there = new Set(liveSecrets(db, ref).map((l) => l.key));
  return keys.filter((k) => !there.has(k));
};

export function createKeyRequest(
  db: Db,
  ref: EnvRef,
  keys: string[],
  userId: string,
  onTx: (tx: Tx, id: string) => void,
  now = Date.now(),
): { id: string; secret: string; expiresAt: Date } {
  return db.transaction((tx) => {
    const mine = (...where: Parameters<typeof and>) =>
      tx
        .select({ n: count() })
        .from(keyRequests)
        .where(and(eq(keyRequests.createdBy, userId), ...where))
        .get()?.n ?? 0;
    const since = (days: number) => gt(keyRequests.createdAt, new Date(now - days * DAY_MS));
    if (mine(eq(keyRequests.status, "reported"), since(30)) >= REPORTS) {
      throw new HttpError(403, "forbidden", "People reported your links, so you can't make new ones for now.");
    }
    if (mine(works(now)) >= LIMITS.openKeyRequests) {
      throw refuse(`You can have ${LIMITS.openKeyRequests} open links. Cancel one first.`);
    }
    if (mine(since(1)) >= LIMITS.keyRequestsPerDay) {
      throw refuse(`You can make ${LIMITS.keyRequestsPerDay} links a day. Try again tomorrow.`);
    }
    const free = stillMissing(tx, ref, keys);
    const taken = keys.filter((k) => !free.includes(k));
    if (taken.length > 0) {
      throw new HttpError(
        409,
        "conflict",
        `${taken.join(", ")} already ${taken.length === 1 ? "has a value" : "have values"} here. A link can only add keys.`,
        taken.map((k) => ({ path: `keys.${k}`, message: `${k} already exists.` })),
      );
    }
    const id = newId();
    const secret = randomBytes(24).toString("base64url");
    const expiresAt = new Date(now + LINK_DAYS * DAY_MS);
    tx.insert(keyRequests)
      .values({
        id,
        ...ref,
        createdBy: userId,
        secretHash: hash(secret),
        keys,
        createdAt: new Date(now),
        expiresAt,
      })
      .run();
    onTx(tx, id);
    return { id, secret, expiresAt };
  });
}

/** The ones that still work, oldest first. */
export function listKeyRequests(db: Db, ref: EnvRef, now = Date.now()): KeyRequestItem[] {
  return db
    .select({ request: keyRequests, email: users.email })
    .from(keyRequests)
    .innerJoin(users, eq(users.id, keyRequests.createdBy))
    .where(and(eq(keyRequests.orgId, ref.orgId), eq(keyRequests.environmentId, ref.environmentId), works(now)))
    .orderBy(asc(keyRequests.id))
    .all()
    .map(({ request: r, email }) => ({
      id: r.id,
      keys: r.keys,
      createdBy: email,
      createdAt: r.createdAt.toISOString(),
      expiresAt: r.expiresAt.toISOString(),
      openedAt: r.openedAt?.toISOString() ?? null,
    }));
}

/** Closes it for good. Throws when someone else was faster, which also undoes what the caller did in `tx`. */
export function closeKeyRequest(tx: Pick<Db, "update">, id: string, status: "filled" | "cancelled" | "reported"): void {
  const closed = tx
    .update(keyRequests)
    .set({ status, closedAt: new Date() })
    .where(and(eq(keyRequests.id, id), eq(keyRequests.status, "open")))
    .returning({ id: keyRequests.id })
    .all();
  if (closed.length === 0) throw gone();
}

/** One of this environment, to cancel. */
export function findKeyRequest(db: Reader, ref: EnvRef, id: string) {
  const row = db
    .select()
    .from(keyRequests)
    .where(
      and(
        eq(keyRequests.id, id),
        eq(keyRequests.orgId, ref.orgId),
        eq(keyRequests.environmentId, ref.environmentId),
        eq(keyRequests.status, "open"),
      ),
    )
    .get();
  if (!row) throw new HttpError(404, "not_found", "Not found.");
  return row;
}

/** What a link leads to, as long as it works and whoever made it is still around. */
export function readLink(db: Reader, secret: string, now = Date.now()) {
  const row = db
    .select({
      request: keyRequests,
      email: users.email,
      role: orgMembers.role,
      project: { slug: projects.slug, name: projects.name },
      env: environments.slug,
    })
    .from(keyRequests)
    .innerJoin(orgs, and(eq(orgs.id, keyRequests.orgId), isNull(orgs.deletedAt)))
    .innerJoin(projects, and(eq(projects.id, keyRequests.projectId), isNull(projects.deletedAt)))
    .innerJoin(environments, eq(environments.id, keyRequests.environmentId))
    .innerJoin(users, and(eq(users.id, keyRequests.createdBy), isNull(users.disabledAt)))
    .innerJoin(orgMembers, and(eq(orgMembers.orgId, keyRequests.orgId), eq(orgMembers.userId, keyRequests.createdBy)))
    .where(and(eq(keyRequests.secretHash, hash(secret)), works(now)))
    .get();
  if (!row) throw gone();
  const { orgId, projectId, environmentId } = row.request;
  const ref = { orgId, projectId, environmentId };
  const keys = stillMissing(db, ref, row.request.keys);
  if (keys.length === 0) throw gone();
  return { ...row, ref, keys };
}

/** True the first time. */
export function markOpened(tx: Pick<Db, "update">, id: string): boolean {
  return (
    tx
      .update(keyRequests)
      .set({ openedAt: new Date() })
      .where(and(eq(keyRequests.id, id), isNull(keyRequests.openedAt)))
      .returning({ id: keyRequests.id })
      .all().length > 0
  );
}
