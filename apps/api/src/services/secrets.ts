import { isValidSecretKey, isValidSecretValue } from "@quickie/shared";
import { and, desc, eq, notInArray, sql } from "drizzle-orm";
import { type AadCtx, openSecret, sealSecret } from "../crypto/envelope";
import type { Keyring } from "../crypto/keyring";
import type { Db } from "../db/client";
import { environments, projects, secrets, secretVersions } from "../db/schema";
import { HttpError } from "../errors";
import { newId } from "../ids";

export type Actor = { type: "user" | "token" | "system"; id: string | null; name: string };
export type EnvRef = { orgId: string; projectId: string; environmentId: string };

const KEEP_VERSIONS = 10;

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
): { created: string[]; updated: string[]; revision: number } {
  for (const [k, v] of Object.entries(values)) {
    if (!isValidSecretKey(k)) throw new HttpError(400, "validation_failed", `Invalid key name: ${k}`);
    if (!isValidSecretValue(v)) throw new HttpError(400, "validation_failed", `Value for ${k} is larger than 64 KiB.`);
  }
  return db.transaction((tx) => {
    const now = new Date();
    const created: string[] = [];
    const updated: string[] = [];
    for (const key of Object.keys(values).sort()) {
      const value = values[key] as string;
      const cur = tx
        .select()
        .from(secrets)
        .where(and(eq(secrets.environmentId, ref.environmentId), eq(secrets.key, key)))
        .get();
      const secretId = cur?.id ?? newId();
      const version = (cur?.version ?? 0) + 1;
      const ctx: AadCtx = { ...ref, secretId, key, version };
      const s = sealSecret(value, ctx, kr);
      if (cur) {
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
            deleted: false,
            createdByType: cur.updatedByType,
            createdById: cur.updatedById,
            createdByName: cur.updatedByName,
            createdAt: cur.updatedAt,
          })
          .run();
        const keep = tx
          .select({ id: secretVersions.id })
          .from(secretVersions)
          .where(and(eq(secretVersions.environmentId, ref.environmentId), eq(secretVersions.key, key)))
          .orderBy(desc(secretVersions.version), desc(secretVersions.id))
          .limit(KEEP_VERSIONS)
          .all()
          .map((r) => r.id);
        tx.delete(secretVersions)
          .where(
            and(
              eq(secretVersions.environmentId, ref.environmentId),
              eq(secretVersions.key, key),
              notInArray(secretVersions.id, keep),
            ),
          )
          .run();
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
        updated.push(key);
      } else {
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
        created.push(key);
      }
    }
    const env = tx
      .update(environments)
      .set({ revision: sql`${environments.revision} + 1` })
      .where(eq(environments.id, ref.environmentId))
      .returning({ revision: environments.revision })
      .get();
    tx.update(projects).set({ secretsUpdatedAt: now }).where(eq(projects.id, ref.projectId)).run();
    return { created, updated, revision: env?.revision ?? 0 };
  });
}

/** Decrypt every secret of one environment into a flat map with sorted keys. */
export function exportEnvironment(db: Db, kr: Keyring, ref: EnvRef): Record<string, string> {
  const rows = db.select().from(secrets).where(eq(secrets.environmentId, ref.environmentId)).all();
  rows.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const out: Record<string, string> = {};
  for (const r of rows) {
    out[r.key] = openSecret(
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
