import {
  LIMITS,
  SHARED_PROJECT,
  type SharedKeyItem,
  type SharedKeysResponse,
  type SharedKeyUse,
  type SharedSource,
} from "@hush/shared";
import { and, asc, desc, eq, inArray, isNull, max, sql } from "drizzle-orm";
import { openSecret } from "../crypto/envelope";
import type { Keyring } from "../crypto/keyring";
import type { Vault } from "../crypto/vault";
import type { Db } from "../db/client";
import { auditLog, auditSharedKeys, environments, projects, secretLinks, secrets } from "../db/schema";
import { HttpError } from "../errors";
import { newId } from "../ids";
import { createProjectRow, DEFAULT_ENVS } from "./projects";

/**
 * Shared keys: one value for many projects. They live in a hidden project of the org, so encryption, versions,
 * restoring and revealing work as for any other secret. An environment links to them, and reads them on the spot:
 * nothing is copied.
 */

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Reader = Pick<Db, "select" | "selectDistinct">;
type Actor = { type: "user" | "token" | "system"; id: string | null; name: string };
type EnvRef = { orgId: string; projectId: string; environmentId: string };
type SecretRow = typeof secrets.$inferSelect;

/** What an environment holds under a name: a value of its own, or a shared key. */
export type LiveSecret = { key: string; row: SecretRow; link: { source: SharedSource; createdAt: Date } | null };
/** For the audit log: a shared key that was read, and at which version. */
export type SharedRead = { sourceSecretId: string; version: number };

const vaultWhere = (orgId: string) => and(eq(projects.orgId, orgId), eq(projects.kind, "shared"));

export const findSharedVault = (db: Reader, orgId: string) => db.select().from(projects).where(vaultWhere(orgId)).get();

/** Made the first time someone saves a shared key. */
export function ensureSharedVault(db: Db, orgId: string, createdBy: string): typeof projects.$inferSelect {
  return db.transaction(
    (tx) =>
      findSharedVault(tx, orgId) ??
      createProjectRow(tx, { orgId, slug: SHARED_PROJECT, name: "Shared keys", kind: "shared", createdBy }).project,
  );
}

/** Every key of an environment with the row that has its value. */
export function liveSecrets(db: Reader, ref: Pick<EnvRef, "orgId" | "environmentId">, key?: string): LiveSecret[] {
  const own = db
    .select()
    .from(secrets)
    .where(and(eq(secrets.environmentId, ref.environmentId), key === undefined ? undefined : eq(secrets.key, key)))
    .all()
    .map((row): LiveSecret => ({ key: row.key, row, link: null }));
  const linked = db
    .select({ key: secretLinks.key, createdAt: secretLinks.createdAt, row: secrets, env: environments.slug })
    .from(secretLinks)
    .innerJoin(secrets, eq(secrets.id, secretLinks.sourceSecretId))
    .innerJoin(environments, eq(environments.id, secrets.environmentId))
    .where(
      and(
        eq(secretLinks.environmentId, ref.environmentId),
        // A value is locked to its org, so a link that someone moved in the database opens nothing.
        eq(secrets.orgId, ref.orgId),
        key === undefined ? undefined : eq(secretLinks.key, key),
      ),
    )
    .all()
    .map(
      ({ key: name, createdAt, row, env }): LiveSecret => ({
        key: name,
        row,
        link: { source: { key: row.key, env }, createdAt },
      }),
    );
  return [...own, ...linked].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** Opens a value where it lives: a shared key under its own name, version and environment. */
export function openLive({ row }: LiveSecret, kr: Keyring, open: typeof openSecret = openSecret): string {
  return open(
    {
      ciphertext: new Uint8Array(row.ciphertext),
      wrappedDek: new Uint8Array(row.wrappedDek),
      kekId: row.kekId,
      encAlg: 1,
    },
    { ...row, secretId: row.id },
    kr,
  );
}

export const sharedReads = (live: LiveSecret[]): SharedRead[] => {
  const reads = live.flatMap(({ link, row }) => (link ? [{ sourceSecretId: row.id, version: row.version }] : []));
  // Two names in one environment can link to the same key.
  return [...new Map(reads.map((r) => [r.sourceSecretId, r])).values()];
};

const sourcesOf = (db: Reader, ref: EnvRef) =>
  db
    .selectDistinct({ orgId: secrets.orgId, environmentId: secrets.environmentId })
    .from(secretLinks)
    .innerJoin(secrets, eq(secrets.id, secretLinks.sourceSecretId))
    .where(eq(secretLinks.environmentId, ref.environmentId))
    .all();

/** Like `vault.read`, with the keys of the shared environments it links to unlocked as well. */
export async function readEnvironment<T>(
  db: Db,
  vault: Vault,
  ref: EnvRef,
  fn: (kr: Keyring) => T | Promise<T>,
): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const sources = sourcesOf(db, ref);
    const unlocked = new Set(sources.map((s) => s.environmentId));
    const out = await vault.read([ref, ...sources], async (kr) => {
      // Someone linked another key while the key service was answering.
      if (sourcesOf(db, ref).some((s) => !unlocked.has(s.environmentId))) return null;
      return { value: await fn(kr) };
    });
    if (out) return out.value;
  }
  throw new HttpError(409, "conflict", "The shared keys of this environment are being changed. Try again.");
}

/** For a write that would put a value where a link is. */
export function assertNotLinked(tx: Reader, environmentId: string, keys: string[]): void {
  const linked = keys.length
    ? tx
        .select({ key: secretLinks.key })
        .from(secretLinks)
        .where(and(eq(secretLinks.environmentId, environmentId), inArray(secretLinks.key, keys)))
        .orderBy(asc(secretLinks.key))
        .all()
        .map((r) => r.key)
    : [];
  if (linked.length === 0) return;
  const names =
    linked.length > 3 ? `${linked.slice(0, 3).join(", ")} and ${linked.length - 3} more` : linked.join(", ");
  throw new HttpError(
    409,
    "conflict",
    linked.length === 1
      ? `${names} comes from a shared key. Change it under Shared keys, or unlink it here first.`
      : `${names} come from shared keys. Change them under Shared keys, or unlink them here first.`,
    linked.map((k) => ({ path: k, message: `${k} is linked to a shared key.` })),
  );
}

const usesOf = (db: Reader, secretIds: string[]) =>
  db
    .select({
      source: secretLinks.sourceSecretId,
      environmentId: secretLinks.environmentId,
      projectId: secretLinks.projectId,
      deletedAt: projects.deletedAt,
      project: projects.slug,
      env: environments.slug,
      key: secretLinks.key,
    })
    .from(secretLinks)
    .innerJoin(environments, eq(environments.id, secretLinks.environmentId))
    .innerJoin(projects, eq(projects.id, environments.projectId))
    .where(inArray(secretLinks.sourceSecretId, secretIds))
    .orderBy(asc(projects.slug), asc(environments.position), asc(secretLinks.key))
    .all();

/**
 * After values changed: raises the revision of every environment that links to them, in the same transaction.
 * The command's cache and the Vercel sync go by that number. Returns the environments, for the log.
 */
export function reachLinks(tx: Tx, environmentId: string, keys: string[], now: Date): string[] {
  if (keys.length === 0) return [];
  const changed = tx
    .select({ id: secrets.id })
    .from(secrets)
    .where(and(eq(secrets.environmentId, environmentId), inArray(secrets.key, keys)))
    .all();
  const uses =
    changed.length > 0
      ? usesOf(
          tx,
          changed.map((s) => s.id),
        )
      : [];
  if (uses.length === 0) return [];
  const envs = [...new Set(uses.map((u) => u.environmentId))];
  tx.update(environments)
    .set({ revision: sql`${environments.revision} + 1` })
    .where(inArray(environments.id, envs))
    .run();
  tx.update(projects)
    .set({ secretsUpdatedAt: now })
    .where(inArray(projects.id, [...new Set(uses.map((u) => u.projectId))]))
    .run();
  return [...new Set(uses.filter((u) => !u.deletedAt).map((u) => `${u.project}/${u.env}`))];
}

/** Before a shared key is deleted. Links of deleted projects don't count, and go. */
export function releaseSource(tx: Tx, rows: SecretRow[]): void {
  if (rows.length === 0) return;
  const ids = rows.map((r) => r.id);
  const uses = usesOf(tx, ids);
  const live = uses.filter((u) => !u.deletedAt);
  if (live.length > 0) {
    const names = [...new Set(live.map((u) => rows.find((r) => r.id === u.source)?.key))].join(", ");
    const places = [...new Set(live.map((u) => `${u.project}/${u.env}`))];
    const shown =
      places.length > 3 ? `${places.slice(0, 3).join(", ")} and ${places.length - 3} more` : places.join(", ");
    throw new HttpError(409, "conflict", `${names} is still used by ${shown}. Unlink it there first.`);
  }
  if (uses.length > 0) tx.delete(secretLinks).where(inArray(secretLinks.sourceSecretId, ids)).run();
}

export function insertLink(tx: Tx, ref: EnvRef, key: string, sourceSecretId: string, actor: Actor, now: Date): void {
  tx.insert(secretLinks)
    .values({
      id: newId(),
      ...ref,
      key,
      sourceSecretId,
      createdByType: actor.type,
      createdById: actor.id,
      createdByName: actor.name,
      createdAt: now,
    })
    .run();
}

export function countLinks(tx: Reader, environmentId: string): number {
  const row = tx
    .select({ n: sql<number>`count(*)` })
    .from(secretLinks)
    .where(eq(secretLinks.environmentId, environmentId))
    .get();
  return Number(row?.n ?? 0);
}

export function assertRoomForSecrets(total: number): void {
  if (total > LIMITS.secretsPerEnvironment) {
    throw new HttpError(
      400,
      "validation_failed",
      `Environment cannot have more than ${LIMITS.secretsPerEnvironment} secrets.`,
    );
  }
}

/** The page with all shared keys. Never decrypts. */
export function listSharedKeys(db: Db, orgId: string): SharedKeysResponse {
  const vault = findSharedVault(db, orgId);
  if (!vault) return { environments: DEFAULT_ENVS.map((e) => ({ ...e })), keys: [] };
  const envs = db
    .select({ id: environments.id, slug: environments.slug, name: environments.name })
    .from(environments)
    .where(eq(environments.projectId, vault.id))
    .orderBy(asc(environments.position))
    .all();
  const rows = db
    .select({
      id: secrets.id,
      environmentId: secrets.environmentId,
      key: secrets.key,
      version: secrets.version,
      updatedAt: secrets.updatedAt,
      type: secrets.updatedByType,
      actorId: secrets.updatedById,
      name: secrets.updatedByName,
    })
    .from(secrets)
    .where(and(eq(secrets.orgId, orgId), eq(secrets.projectId, vault.id)))
    .orderBy(asc(secrets.key))
    .all();
  const ids = rows.map((r) => r.id);
  const uses = ids.length > 0 ? usesOf(db, ids).filter((u) => !u.deletedAt) : [];
  const last = lastReads(db, ids);

  const keys = new Map<string, SharedKeyItem & { readId: string }>();
  for (const row of rows) {
    const env = envs.find((e) => e.id === row.environmentId)?.slug ?? "";
    const item = keys.get(row.key) ?? {
      key: row.key,
      values: Object.fromEntries(envs.map((e) => [e.slug, null])),
      usedBy: [] as SharedKeyUse[],
      lastRead: null,
      readId: "",
    };
    keys.set(row.key, item);
    item.values[env] = {
      version: row.version,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: { type: row.type, id: row.actorId, name: row.name },
    };
    const read = last.get(row.id);
    if (read && read.id > item.readId) {
      item.readId = read.id;
      item.lastRead = { at: read.at.toISOString(), project: read.project, env: read.env, by: read.by };
    }
  }
  // In the order of the query: by project, then environment.
  for (const u of uses) {
    const source = rows.find((r) => r.id === u.source);
    const sharedEnv = envs.find((e) => e.id === source?.environmentId)?.slug ?? "";
    keys.get(source?.key ?? "")?.usedBy.push({ project: u.project, env: u.env, key: u.key, sharedEnv });
  }
  return {
    environments: envs.map(({ slug, name }) => ({ slug, name })),
    keys: [...keys.values()].map(({ readId: _, ...item }) => item),
  };
}

function lastReads(db: Reader, secretIds: string[]) {
  const newest = secretIds.length
    ? db
        .select({ source: auditSharedKeys.sourceSecretId, auditId: max(auditSharedKeys.auditId) })
        .from(auditSharedKeys)
        .where(inArray(auditSharedKeys.sourceSecretId, secretIds))
        .groupBy(auditSharedKeys.sourceSecretId)
        .all()
    : [];
  const ids = [...new Set(newest.flatMap((n) => n.auditId ?? []))];
  const events = ids.length
    ? db
        .select({
          id: auditLog.id,
          at: auditLog.createdAt,
          project: auditLog.projectSlug,
          env: auditLog.environmentSlug,
          by: auditLog.actorName,
        })
        .from(auditLog)
        .where(inArray(auditLog.id, ids))
        .orderBy(desc(auditLog.id))
        .all()
    : [];
  return new Map(
    newest.flatMap(({ source, auditId }) => {
      const e = events.find((x) => x.id === auditId);
      return e ? [[source, { ...e, project: e.project ?? "", env: e.env ?? "" }] as const] : [];
    }),
  );
}

/** Finds the shared keys that a request names, by name and environment. */
export function findSource(tx: Reader, orgId: string, { key, env }: SharedSource): SecretRow {
  const row = tx
    .select({ secret: secrets })
    .from(secrets)
    .innerJoin(environments, eq(environments.id, secrets.environmentId))
    .innerJoin(projects, eq(projects.id, environments.projectId))
    .where(and(vaultWhere(orgId), isNull(projects.deletedAt), eq(environments.slug, env), eq(secrets.key, key)))
    .get();
  if (!row) throw new HttpError(404, "not_found", `There is no shared key ${key} for ${env}.`);
  return row.secret;
}
