import { and, eq, isNull, ne, notInArray, or } from "drizzle-orm";
import type { Db } from "../db/client";
import { environmentKeys, environments, kekCanary, secrets, secretVersions } from "../db/schema";
import { newId } from "../ids";
import { type Logger, silentLogger } from "../log";
import { CanaryMismatchError, checkCanaries, primaryCanaryOk, writeCanary } from "./canary";
import { DecryptError, openSecret, rewrapDek } from "./envelope";
import type { Keyring } from "./keyring";
import { KeyServiceError } from "./kms";
import type { MasterKeys } from "./master";
import { openWithRecovery, sealForRecovery } from "./recovery";

type EnvRef = { orgId: string; environmentId: string };
type EnvironmentKey = typeof environmentKeys.$inferSelect;

const CHECK_OK_MS = 60_000;
const CHECK_FAILED_MS = 10_000;
const enc = new TextEncoder();

function keyAad(ref: EnvRef, id: string): Uint8Array {
  return enc.encode(`hush/v1|env-key|${ref.orgId}|${ref.environmentId}|${id}`);
}

async function lock(keys: MasterKeys, key: Uint8Array, aad: Uint8Array) {
  const wrapped = await keys.primary.wrap(key, aad);
  // Losing this key loses the environment, so prove it opens before anything depends on it.
  const check = await keys.primary.unwrap(wrapped, aad);
  if (!Buffer.from(check).equals(key)) throw new KeyServiceError("round trip failed");
  check.fill(0);
  return {
    masterKeyId: keys.primary.id,
    wrappedKey: Buffer.from(wrapped),
    recoveryKeyId: keys.recovery ?? null,
    recoveryWrappedKey: keys.recovery ? Buffer.from(sealForRecovery(keys.recovery, key, aad)) : null,
  };
}

/** Unlocks one environment's key: with its master key, or with the private recovery key when that is all there is. */
async function openEnvironmentKey(row: EnvironmentKey, keys: MasterKeys): Promise<Uint8Array> {
  const aad = keyAad(row, row.id);
  if (keys.recoveryPrivate) {
    if (!row.recoveryWrappedKey) throw new DecryptError();
    return openWithRecovery(keys.recoveryPrivate, new Uint8Array(row.recoveryWrappedKey), aad);
  }
  const master = keys.byId.get(row.masterKeyId);
  if (!master) throw new DecryptError();
  return master.unwrap(new Uint8Array(row.wrappedKey), aad);
}

/**
 * Hands out the keys of one environment at a time. Every environment has its own key,
 * stored locked by the master key, so opening a whole environment is one call to the key service.
 * An unlocked key lives only while the callback runs.
 */
export function createVault(db: Db, keys: MasterKeys, log: Logger = silentLogger) {
  const find = (environmentId: string) =>
    db.select().from(environmentKeys).where(eq(environmentKeys.environmentId, environmentId)).get();

  async function create(ref: EnvRef): Promise<EnvironmentKey> {
    const id = newId();
    const key = crypto.getRandomValues(new Uint8Array(32));
    try {
      const locked = await lock(keys, key, keyAad(ref, id));
      db.insert(environmentKeys)
        .values({ id, orgId: ref.orgId, environmentId: ref.environmentId, createdAt: new Date(), ...locked })
        .onConflictDoNothing({ target: environmentKeys.environmentId })
        .run();
    } finally {
      key.fill(0);
    }
    // Another request may have been first. Its key is the one that counts.
    const row = find(ref.environmentId);
    if (!row) throw new DecryptError();
    return row;
  }

  async function using<T>(row: EnvironmentKey, fn: (kr: Keyring) => T | Promise<T>): Promise<T> {
    const key = await openEnvironmentKey(row, keys);
    try {
      return await fn({ primaryId: row.id, keys: new Map([...keys.local.keys, [row.id, key]]) });
    } finally {
      key.fill(0);
    }
  }

  /** For opening values, of one environment or of several at once. */
  async function read<T>(ref: EnvRef | EnvRef[], fn: (kr: Keyring) => T | Promise<T>): Promise<T> {
    const rows = [ref].flat().flatMap((r) => find(r.environmentId) ?? []);
    const opened = await Promise.allSettled(rows.map((row) => openEnvironmentKey(row, keys)));
    const own = opened.flatMap((o) => (o.status === "fulfilled" ? [o.value] : []));
    try {
      const failed = opened.find((o) => o.status === "rejected");
      if (failed) throw failed.reason;
      const entries = rows.map((row, i): [string, Uint8Array] => [row.id, own[i] as Uint8Array]);
      return await fn({ primaryId: "", keys: new Map([...keys.local.keys, ...entries]) });
    } finally {
      for (const key of own) key.fill(0);
    }
  }

  /** For saving values. The environment's key is made on first use. */
  async function write<T>(ref: EnvRef, fn: (kr: Keyring) => T | Promise<T>): Promise<T> {
    return using(find(ref.environmentId) ?? (await create(ref)), fn);
  }

  let locked = false;
  let verified = false;
  let last: { until: number; ok: boolean } | undefined;
  let running: Promise<boolean> | undefined;

  async function runCheck(): Promise<boolean> {
    let ok = false;
    try {
      if (verified) ok = await primaryCanaryOk(db, keys.primary);
      else {
        await checkCanaries(db, keys);
        ok = verified = true;
      }
    } catch (e) {
      if (e instanceof CanaryMismatchError) {
        locked = true;
        log.error("kek_canary_mismatch", { note: "locked until restart" });
      } else log.error("kek_unavailable", { reason: e instanceof KeyServiceError ? e.reason : "error" });
    }
    if (keys.primary.remote) last = { ok, until: Date.now() + (ok ? CHECK_OK_MS : CHECK_FAILED_MS) };
    return ok;
  }

  /** Whether the master key works right now. A remote key is asked at most once a minute. */
  async function check(): Promise<boolean> {
    if (locked) return false;
    if (last && Date.now() < last.until) return last.ok;
    running ??= runCheck().finally(() => {
      running = undefined;
    });
    return running;
  }

  /** The keys do not belong to this database. A key service that is only down does not lock anything. */
  let first: Promise<boolean> | undefined;
  async function isLocked(): Promise<boolean> {
    first ??= check();
    await first;
    return locked;
  }

  /** Brings stored keys up to date with the configuration. Safe to stop and repeat at any point. */
  async function upkeep(): Promise<{ relocked: number; moved: number; failed: number }> {
    const done = { relocked: 0, moved: 0, failed: 0 };
    if (await isLocked()) return done;
    const guard = async (environmentId: string, fn: () => Promise<void>) => {
      try {
        await fn();
      } catch (e) {
        done.failed++;
        log.error("key_upkeep_failed", { environmentId, err: e instanceof Error ? e.name : "error" });
      }
    };
    const outdated = keys.recovery
      ? or(
          ne(environmentKeys.masterKeyId, keys.primary.id),
          isNull(environmentKeys.recoveryKeyId),
          ne(environmentKeys.recoveryKeyId, keys.recovery),
        )
      : ne(environmentKeys.masterKeyId, keys.primary.id);
    for (const row of db.select().from(environmentKeys).where(outdated).all()) {
      await guard(row.environmentId, async () => {
        await relock(db, keys, row);
        done.relocked++;
      });
    }
    const ownKeys = db.select({ id: environmentKeys.id }).from(environmentKeys);
    const pending = new Map<string, EnvRef>();
    for (const table of [secrets, secretVersions]) {
      const rows = db
        .selectDistinct({ environmentId: environments.id, orgId: environments.orgId })
        .from(table)
        .innerJoin(environments, eq(environments.id, table.environmentId))
        .where(notInArray(table.kekId, ownKeys))
        .all();
      for (const r of rows) pending.set(r.environmentId, r);
    }
    for (const ref of pending.values()) {
      await guard(ref.environmentId, async () => {
        done.moved += await write(ref, (kr) => moveRows(db, ref.environmentId, kr));
      });
    }
    if (done.relocked || done.moved || done.failed) log.info("key_upkeep", done);
    return done;
  }

  return { read, write, check, isLocked, upkeep, keys };
}

export type Vault = ReturnType<typeof createVault>;

async function relock(db: Db, keys: MasterKeys, row: EnvironmentKey): Promise<void> {
  const key = await openEnvironmentKey(row, keys);
  try {
    const locked = await lock(keys, key, keyAad(row, row.id));
    db.update(environmentKeys).set(locked).where(eq(environmentKeys.id, row.id)).run();
  } finally {
    key.fill(0);
  }
}

/** Moves values that a local master key locks directly onto their environment's key. Values are never rewritten. */
function moveRows(db: Db, environmentId: string, kr: Keyring): number {
  return db.transaction((tx) => {
    let moved = 0;
    for (const table of [secrets, secretVersions]) {
      const ids = tx
        .select({ id: table.id })
        .from(table)
        .where(and(eq(table.environmentId, environmentId), ne(table.kekId, kr.primaryId)))
        .all();
      for (const { id } of ids) {
        const row = tx.select().from(table).where(eq(table.id, id)).get();
        if (!row) continue;
        const context = { ...row, secretId: "secretId" in row ? String(row.secretId) : row.id };
        const next = rewrapDek({ ...row, encAlg: 1 }, context, kr);
        openSecret(next, context, kr);
        tx.update(table)
          .set({ wrappedDek: Buffer.from(next.wrappedDek), kekId: next.kekId })
          .where(eq(table.id, id))
          .run();
        moved++;
      }
    }
    return moved;
  });
}

/** After losing the key service: opens every environment key with the private recovery key and locks it with the current master key. */
export async function recoverKeys(db: Db, keys: MasterKeys): Promise<number> {
  if (!keys.recoveryPrivate) throw new Error("recovery needs the private recovery key");
  const rows = db.select().from(environmentKeys).all();
  for (const row of rows) await relock(db, keys, row);
  // The old canaries belong to a key that no longer exists.
  db.delete(kekCanary).run();
  await writeCanary(db, keys.primary);
  return rows.length;
}
