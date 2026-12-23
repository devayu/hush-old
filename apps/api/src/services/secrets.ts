import {
  type ActorSnapshot,
  isValidSecretKey,
  isValidSecretValue,
  LIMITS,
  type SecretBatchResponse,
  type SecretCopyResponse,
  type SecretRevealResponse,
  type SecretVersionsResponse,
  type SecretWriteResponse,
} from "@hush/shared";
import { and, desc, eq, notInArray, sql } from "drizzle-orm";
import type { Principal } from "../auth/principal";
import * as envelope from "../crypto/envelope";
import type { Keyring } from "../crypto/keyring";
import type { Db } from "../db/client";
import { apiTokens, environments, projects, secrets, secretVersions, users } from "../db/schema";
import { HttpError, notFound } from "../errors";
import { newId } from "../ids";
import type { DbOrTx } from "./audit";
import { reserveStorage } from "./quota";

export type Actor = ActorSnapshot;
export type EnvRef = { orgId: string; projectId: string; environmentId: string };
export type OpenSecretFn = typeof envelope.openSecret;

const KEEP_VERSIONS = 10;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

function compareKey(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Snapshot the current principal into `{ type, id, name }` for secret rows (PLAN B2). */
export function resolveActor(db: DbOrTx, p: Principal): Actor {
  if (p.kind === "token") {
    const t = db.select({ name: apiTokens.name }).from(apiTokens).where(eq(apiTokens.id, p.tokenId)).get();
    return { type: "token", id: p.tokenId, name: t?.name ?? "token" };
  }
  const u = db.select({ email: users.email }).from(users).where(eq(users.id, p.userId)).get();
  return { type: "user", id: p.userId, name: u?.email ?? "user" };
}

function archiveAndPrune(tx: Tx, cur: typeof secrets.$inferSelect, deleted: boolean): void {
  tx.insert(secretVersions)
    .values({
      id: newId(),
      secretId: cur.id,
      orgId: cur.orgId,
      projectId: cur.projectId,
      environmentId: cur.environmentId,
      key: cur.key,
      version: cur.version,
      ciphertext: cur.ciphertext,
      wrappedDek: cur.wrappedDek,
      kekId: cur.kekId,
      encAlg: cur.encAlg,
      deleted,
      createdByType: cur.updatedByType,
      createdById: cur.updatedById,
      createdByName: cur.updatedByName,
      createdAt: cur.updatedAt,
    })
    .run();

  const keep = tx
    .select({ id: secretVersions.id })
    .from(secretVersions)
    .where(and(eq(secretVersions.environmentId, cur.environmentId), eq(secretVersions.key, cur.key)))
    .orderBy(desc(secretVersions.version), desc(secretVersions.id))
    .limit(KEEP_VERSIONS)
    .all()
    .map((r) => r.id);

  if (keep.length > 0) {
    tx.delete(secretVersions)
      .where(
        and(
          eq(secretVersions.environmentId, cur.environmentId),
          eq(secretVersions.key, cur.key),
          notInArray(secretVersions.id, keep),
        ),
      )
      .run();
  }
}

/** Monotonic version for a newly inserted secret row (higher than any historical version for this env+key). */
function nextVersionForCreate(tx: Tx, environmentId: string, key: string): number {
  const row = tx
    .select({ maxVer: sql<number | null>`max(${secretVersions.version})` })
    .from(secretVersions)
    .where(and(eq(secretVersions.environmentId, environmentId), eq(secretVersions.key, key)))
    .get();
  return (row?.maxVer !== null && row?.maxVer !== undefined ? Number(row.maxVer) : 0) + 1;
}

function countEnvSecrets(tx: Tx, environmentId: string): number {
  const row = tx
    .select({ count: sql<number>`count(*)` })
    .from(secrets)
    .where(eq(secrets.environmentId, environmentId))
    .get();
  return Number(row?.count ?? 0);
}

function bumpRevisionAndTimestamp(tx: Tx, ref: EnvRef, now: Date): number {
  const env = tx
    .update(environments)
    .set({ revision: sql`${environments.revision} + 1` })
    .where(eq(environments.id, ref.environmentId))
    .returning({ revision: environments.revision })
    .get();
  tx.update(projects).set({ secretsUpdatedAt: now }).where(eq(projects.id, ref.projectId)).run();
  return env?.revision ?? 0;
}

function currentEnvRevision(tx: Tx, environmentId: string): number {
  const env = tx
    .select({ revision: environments.revision })
    .from(environments)
    .where(eq(environments.id, environmentId))
    .get();
  return env?.revision ?? 0;
}

function writeSecretRow(
  tx: Tx,
  kr: Keyring,
  ref: EnvRef,
  key: string,
  value: string,
  actor: Actor,
  now: Date,
  cur: typeof secrets.$inferSelect | undefined,
): { version: number; created: boolean } {
  if (cur) {
    archiveAndPrune(tx, cur, false);
    const version = cur.version + 1;
    const ctx: envelope.AadCtx = { ...ref, secretId: cur.id, key, version };
    const s = envelope.sealSecret(value, ctx, kr);
    tx.update(secrets)
      .set({
        version,
        ciphertext: Buffer.from(s.ciphertext),
        wrappedDek: Buffer.from(s.wrappedDek),
        kekId: s.kekId,
        encAlg: s.encAlg,
        updatedByType: actor.type,
        updatedById: actor.id,
        updatedByName: actor.name,
        updatedAt: now,
      })
      .where(eq(secrets.id, cur.id))
      .run();
    return { version, created: false };
  }

  const secretId = newId();
  const version = nextVersionForCreate(tx, ref.environmentId, key);
  const ctx: envelope.AadCtx = { ...ref, secretId, key, version };
  const s = envelope.sealSecret(value, ctx, kr);
  tx.insert(secrets)
    .values({
      id: secretId,
      ...ref,
      key,
      version,
      ciphertext: Buffer.from(s.ciphertext),
      wrappedDek: Buffer.from(s.wrappedDek),
      kekId: s.kekId,
      encAlg: s.encAlg,
      createdByType: actor.type,
      createdById: actor.id,
      createdByName: actor.name,
      updatedByType: actor.type,
      updatedById: actor.id,
      updatedByName: actor.name,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return { version, created: true };
}

function normalizeIfMatch(raw: string): string {
  let s = raw.trim();
  if (s.startsWith("W/")) s = s.slice(2).trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1);
  return s;
}

/**
 * Create or update keys in one environment, in one transaction: snapshot the
 * old row into `secret_versions`, seal with a fresh DEK, bump the environment
 * revision and the project's `secrets_updated_at`.
 */
export function upsertSecrets(
  db: Db,
  kr: Keyring,
  ref: EnvRef,
  values: Record<string, string>,
  actor: Actor,
  onTx?: (tx: DbOrTx, res: { created: string[]; updated: string[]; revision: number }) => void,
): { created: string[]; updated: string[]; revision: number } {
  for (const [k, v] of Object.entries(values)) {
    if (!isValidSecretKey(k)) throw new HttpError(400, "validation_failed", `Invalid key name: ${k}`);
    if (!isValidSecretValue(v)) throw new HttpError(400, "validation_failed", `Value for ${k} is larger than 64 KiB.`);
  }
  return db.transaction((tx) => {
    const now = new Date();
    const created: string[] = [];
    const updated: string[] = [];
    for (const key of Object.keys(values).sort(compareKey)) {
      const value = values[key] as string;
      const cur = tx
        .select()
        .from(secrets)
        .where(and(eq(secrets.environmentId, ref.environmentId), eq(secrets.key, key)))
        .get();
      const res = writeSecretRow(tx, kr, ref, key, value, actor, now, cur);
      if (res.created) created.push(key);
      else updated.push(key);
    }
    const result = { created, updated, revision: bumpRevisionAndTimestamp(tx, ref, now) };
    onTx?.(tx, result);
    return result;
  });
}

/** PUT E/secrets/:key with optional `If-Match: "<version>"` (412 on mismatch). */
export function putSecret(
  db: Db,
  kr: Keyring,
  ref: EnvRef,
  key: string,
  value: string,
  actor: Actor,
  opts: {
    ifMatch?: string;
    onTx?: (tx: DbOrTx, res: { key: string; version: number; created: boolean; revision: number }) => void;
  } = {},
): { key: string; version: number; created: boolean; revision: number } {
  if (!isValidSecretKey(key)) throw new HttpError(400, "validation_failed", `Invalid key name: ${key}`);
  if (!isValidSecretValue(value)) {
    throw new HttpError(400, "validation_failed", `Value for ${key} is larger than 64 KiB.`);
  }
  reserveStorage(db, ref.orgId, Buffer.byteLength(value));

  return db.transaction((tx) => {
    const cur = tx
      .select()
      .from(secrets)
      .where(and(eq(secrets.environmentId, ref.environmentId), eq(secrets.key, key)))
      .get();

    if (opts.ifMatch !== undefined) {
      const raw = opts.ifMatch.trim();
      // `If-Match: "0"` means create-only: the key must not exist yet.
      if (raw === '"0"') {
        if (cur) throw new HttpError(412, "precondition_failed", `${key} already exists in this environment.`);
      } else if (!cur || normalizeIfMatch(raw) !== String(cur.version)) {
        throw new HttpError(412, "precondition_failed", "Secret version does not match If-Match.");
      }
    }

    if (!cur && countEnvSecrets(tx, ref.environmentId) >= LIMITS.secretsPerEnvironment) {
      throw new HttpError(
        400,
        "validation_failed",
        `Environment cannot have more than ${LIMITS.secretsPerEnvironment} secrets.`,
      );
    }

    const now = new Date();
    const { version, created } = writeSecretRow(tx, kr, ref, key, value, actor, now, cur);
    const revision = bumpRevisionAndTimestamp(tx, ref, now);
    const result = { key, version, created, revision };
    opts.onTx?.(tx, result);
    return result;
  });
}

/** DELETE E/secrets/:key: archives current row into `secret_versions` (`deleted = true`), hard-deletes from `secrets`. */
export function deleteSecret(
  db: Db,
  ref: EnvRef,
  key: string,
  onTx?: (tx: DbOrTx, info: { key: string; version: number; revision: number }) => void,
): void {
  db.transaction((tx) => {
    const cur = tx
      .select()
      .from(secrets)
      .where(and(eq(secrets.environmentId, ref.environmentId), eq(secrets.key, key)))
      .get();
    if (!cur) throw notFound();

    archiveAndPrune(tx, cur, true);
    tx.delete(secrets).where(eq(secrets.id, cur.id)).run();
    const revision = bumpRevisionAndTimestamp(tx, ref, new Date());
    onTx?.(tx, { key: cur.key, version: cur.version, revision });
  });
}

/** GET E/secrets/:key (reveal): decrypts one secret with its AAD context. */
export function revealSecret(
  db: Db,
  kr: Keyring,
  ref: EnvRef,
  key: string,
  openSecretFn: OpenSecretFn = envelope.openSecret,
): SecretRevealResponse {
  const row = db
    .select()
    .from(secrets)
    .where(and(eq(secrets.environmentId, ref.environmentId), eq(secrets.key, key)))
    .get();
  if (!row) throw notFound();

  const value = openSecretFn(
    {
      ciphertext: new Uint8Array(row.ciphertext),
      wrappedDek: new Uint8Array(row.wrappedDek),
      kekId: row.kekId,
      encAlg: 1,
    },
    { ...ref, secretId: row.id, key: row.key, version: row.version },
    kr,
  );

  return {
    key: row.key,
    value,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: {
      type: row.updatedByType,
      id: row.updatedById,
      name: row.updatedByName,
    },
  };
}

/** GET E/secrets/:key/versions: metadata only, never decrypts. */
export function listSecretVersions(db: Db, ref: EnvRef, key: string): SecretVersionsResponse {
  const rows = db
    .select({
      version: secretVersions.version,
      deleted: secretVersions.deleted,
      createdAt: secretVersions.createdAt,
      createdByType: secretVersions.createdByType,
      createdById: secretVersions.createdById,
      createdByName: secretVersions.createdByName,
    })
    .from(secretVersions)
    .where(and(eq(secretVersions.environmentId, ref.environmentId), eq(secretVersions.key, key)))
    .orderBy(desc(secretVersions.version), desc(secretVersions.id))
    .all();

  if (rows.length === 0) {
    const live = db
      .select({ id: secrets.id })
      .from(secrets)
      .where(and(eq(secrets.environmentId, ref.environmentId), eq(secrets.key, key)))
      .get();
    if (!live) throw notFound();
  }

  return {
    versions: rows.map((r) => ({
      version: r.version,
      deleted: r.deleted,
      createdAt: r.createdAt.toISOString(),
      createdBy: {
        type: r.createdByType,
        id: r.createdById,
        name: r.createdByName,
      },
    })),
  };
}

/**
 * POST E/secrets/:key/restore: decrypt the target historical version under its original AAD context,
 * then re-encrypt with a fresh DEK under the new live version's context (PLAN B5).
 */
export function restoreSecret(
  db: Db,
  kr: Keyring,
  ref: EnvRef,
  key: string,
  targetVersion: number,
  actor: Actor,
  opts: {
    openSecretFn?: OpenSecretFn;
    onTx?: (tx: DbOrTx, info: { key: string; version: number; fromVersion: number; revision: number }) => void;
  } = {},
): SecretWriteResponse {
  const openFn = opts.openSecretFn ?? envelope.openSecret;
  return db.transaction((tx) => {
    const ver = tx
      .select()
      .from(secretVersions)
      .where(
        and(
          eq(secretVersions.environmentId, ref.environmentId),
          eq(secretVersions.key, key),
          eq(secretVersions.version, targetVersion),
        ),
      )
      .orderBy(desc(secretVersions.id))
      .get();
    if (!ver) throw notFound();

    const plaintext = openFn(
      {
        ciphertext: new Uint8Array(ver.ciphertext),
        wrappedDek: new Uint8Array(ver.wrappedDek),
        kekId: ver.kekId,
        encAlg: 1,
      },
      {
        orgId: ver.orgId,
        projectId: ver.projectId,
        environmentId: ver.environmentId,
        secretId: ver.secretId,
        key: ver.key,
        version: ver.version,
      },
      kr,
    );

    const cur = tx
      .select()
      .from(secrets)
      .where(and(eq(secrets.environmentId, ref.environmentId), eq(secrets.key, key)))
      .get();

    if (!cur && countEnvSecrets(tx, ref.environmentId) >= LIMITS.secretsPerEnvironment) {
      throw new HttpError(
        400,
        "validation_failed",
        `Environment cannot have more than ${LIMITS.secretsPerEnvironment} secrets.`,
      );
    }

    reserveStorage(db, ref.orgId, Buffer.byteLength(plaintext));
    const now = new Date();
    const { version } = writeSecretRow(tx, kr, ref, key, plaintext, actor, now, cur);
    const revision = bumpRevisionAndTimestamp(tx, ref, now);
    opts.onTx?.(tx, { key, version, fromVersion: targetVersion, revision });
    return { key, version };
  });
}

/**
 * POST E/secrets/batch: atomic upsert + delete in one transaction.
 * `createOnly`: 409 and no writes if any upsert key already exists.
 */
export function batchSecrets(
  db: Db,
  kr: Keyring,
  ref: EnvRef,
  input: { upsert: Record<string, string>; delete: string[]; createOnly?: boolean },
  actor: Actor,
  onTx?: (tx: DbOrTx, res: SecretBatchResponse) => void,
): SecretBatchResponse {
  const upsertKeys = Object.keys(input.upsert).sort(compareKey);
  const deleteKeys = [...new Set(input.delete)].sort(compareKey);

  for (const k of upsertKeys) {
    if (!isValidSecretKey(k)) throw new HttpError(400, "validation_failed", `Invalid key name: ${k}`);
    const v = input.upsert[k] as string;
    if (!isValidSecretValue(v)) {
      throw new HttpError(400, "validation_failed", `Value for ${k} is larger than 64 KiB.`);
    }
  }
  for (const k of deleteKeys) {
    if (!isValidSecretKey(k)) throw new HttpError(400, "validation_failed", `Invalid key name: ${k}`);
    if (k in input.upsert) {
      throw new HttpError(400, "validation_failed", `Key ${k} cannot appear in both upsert and delete.`);
    }
  }
  if (upsertKeys.length + deleteKeys.length > LIMITS.batchMaxKeys) {
    throw new HttpError(400, "validation_failed", `Batch may contain at most ${LIMITS.batchMaxKeys} keys.`);
  }
  reserveStorage(
    db,
    ref.orgId,
    upsertKeys.reduce((n, k) => n + Buffer.byteLength(input.upsert[k] as string), 0),
  );

  return db.transaction((tx) => {
    const existingRows = tx.select().from(secrets).where(eq(secrets.environmentId, ref.environmentId)).all();
    const existingByKey = new Map<string, typeof secrets.$inferSelect>();
    for (const r of existingRows) existingByKey.set(r.key, r);

    if (input.createOnly) {
      const taken = upsertKeys.filter((k) => existingByKey.has(k));
      if (taken.length > 0) {
        throw new HttpError(
          409,
          "conflict",
          taken.length === 1
            ? `${taken[0]} already exists in this environment.`
            : `Keys already exist in this environment: ${taken.join(", ")}.`,
          taken.map((k) => ({ path: `upsert.${k}`, message: `${k} already exists.` })),
        );
      }
    }

    let newAdds = 0;
    for (const k of upsertKeys) {
      if (!existingByKey.has(k)) newAdds++;
    }
    let existingDeletes = 0;
    for (const k of deleteKeys) {
      if (existingByKey.has(k)) existingDeletes++;
    }
    if (existingRows.length - existingDeletes + newAdds > LIMITS.secretsPerEnvironment) {
      throw new HttpError(
        400,
        "validation_failed",
        `Environment cannot have more than ${LIMITS.secretsPerEnvironment} secrets.`,
      );
    }

    const now = new Date();
    const created: string[] = [];
    const updated: string[] = [];
    const deleted: string[] = [];

    for (const key of upsertKeys) {
      const value = input.upsert[key] as string;
      const cur = existingByKey.get(key);
      const res = writeSecretRow(tx, kr, ref, key, value, actor, now, cur);
      if (res.created) created.push(key);
      else updated.push(key);
    }

    for (const key of deleteKeys) {
      const cur = existingByKey.get(key);
      if (!cur) continue;
      archiveAndPrune(tx, cur, true);
      tx.delete(secrets).where(eq(secrets.id, cur.id)).run();
      deleted.push(key);
    }

    const changed = created.length + updated.length + deleted.length > 0;
    const revision = changed ? bumpRevisionAndTimestamp(tx, ref, now) : currentEnvRevision(tx, ref.environmentId);
    const result: SecretBatchResponse = { created, updated, deleted, revision };
    onTx?.(tx, result);
    return result;
  });
}

/**
 * POST E/secrets/copy: decrypt each copied secret under the source AAD context
 * and re-encrypt with a fresh DEK under the target AAD context in one transaction.
 */
export function copySecrets(
  db: Db,
  from: Keyring,
  to: Keyring,
  srcRef: EnvRef,
  dstRef: EnvRef,
  overwrite: boolean,
  actor: Actor,
  opts: {
    openSecretFn?: OpenSecretFn;
    onTx?: (tx: DbOrTx, res: SecretCopyResponse) => void;
  } = {},
): SecretCopyResponse {
  const openFn = opts.openSecretFn ?? envelope.openSecret;
  return db.transaction((tx) => {
    const srcRows = tx.select().from(secrets).where(eq(secrets.environmentId, srcRef.environmentId)).all();
    srcRows.sort((a, b) => compareKey(a.key, b.key));

    const dstRows = tx.select().from(secrets).where(eq(secrets.environmentId, dstRef.environmentId)).all();
    const dstByKey = new Map<string, typeof secrets.$inferSelect>();
    for (const r of dstRows) dstByKey.set(r.key, r);

    let newAdds = 0;
    for (const r of srcRows) {
      if (!dstByKey.has(r.key)) newAdds++;
    }
    if (dstRows.length + newAdds > LIMITS.secretsPerEnvironment) {
      throw new HttpError(
        400,
        "validation_failed",
        `Environment cannot have more than ${LIMITS.secretsPerEnvironment} secrets.`,
      );
    }

    reserveStorage(
      db,
      dstRef.orgId,
      srcRows.reduce((n, r) => n + (overwrite || !dstByKey.has(r.key) ? r.ciphertext.byteLength : 0), 0),
    );

    const now = new Date();
    const copied: string[] = [];
    const skipped: string[] = [];

    for (const src of srcRows) {
      const existing = dstByKey.get(src.key);
      if (existing && !overwrite) {
        skipped.push(src.key);
        continue;
      }
      const plaintext = openFn(
        {
          ciphertext: new Uint8Array(src.ciphertext),
          wrappedDek: new Uint8Array(src.wrappedDek),
          kekId: src.kekId,
          encAlg: 1,
        },
        {
          orgId: src.orgId,
          projectId: src.projectId,
          environmentId: src.environmentId,
          secretId: src.id,
          key: src.key,
          version: src.version,
        },
        from,
      );
      writeSecretRow(tx, to, dstRef, src.key, plaintext, actor, now, existing);
      copied.push(src.key);
    }

    const revision =
      copied.length > 0 ? bumpRevisionAndTimestamp(tx, dstRef, now) : currentEnvRevision(tx, dstRef.environmentId);
    const result: SecretCopyResponse = { copied, skipped, revision };
    opts.onTx?.(tx, result);
    return result;
  });
}

/** Decrypt every secret of one environment into a flat map with sorted keys. */
export function exportEnvironment(
  db: Db,
  kr: Keyring,
  ref: EnvRef,
  openSecretFn: OpenSecretFn = envelope.openSecret,
): Record<string, string> {
  const rows = db.select().from(secrets).where(eq(secrets.environmentId, ref.environmentId)).all();
  rows.sort((a, b) => compareKey(a.key, b.key));
  const out: Record<string, string> = {};
  for (const r of rows) {
    out[r.key] = openSecretFn(
      {
        ciphertext: new Uint8Array(r.ciphertext),
        wrappedDek: new Uint8Array(r.wrappedDek),
        kekId: r.kekId,
        encAlg: 1,
      },
      { ...ref, secretId: r.id, key: r.key, version: r.version },
      kr,
    );
  }
  return out;
}
