import { planVercelPush, VERCEL_KEPT, type VercelEnvItem, type VercelSkippedKey, vercelTargetsOf } from "@hush/shared";
import { and, asc, eq, isNull, lte, ne, notInArray, or } from "drizzle-orm";
import { KeyServiceError } from "../crypto/kms";
import type { Vault } from "../crypto/vault";
import type { Db } from "../db/client";
import { environments, projects, vercelConnections, vercelLinks, vercelTargets, vercelVars } from "../db/schema";
import type { Logger } from "../log";
import type { Alerts } from "../services/alerts";
import { type AuditRowInput, writeAuditRow } from "../services/audit";
import { type LiveSecret, liveSecrets, openLive, readEnvironment, sharedReads } from "../services/shared-keys";
import { explainVercelError, type Installation, type VercelClient, VercelError } from "./client";

/** Several edits in a row become one push. */
const SETTLE_MS = 400;
const SWEEP_MS = 60_000;
const SETTLE_LIMIT_MS = 15_000;
const PARALLEL_PROJECTS = 4;
const RETRY_MINUTES = [1, 5, 15, 60, 360];
/** How soon to try again for keys Vercel kept. Someone may have deleted them there. */
const RECHECK_MINUTES = 10;
/** Tell the owner once, after about 20 minutes of failures. */
const EMAIL_AT_ATTEMPT = 4;

/** Vercel took the variables but refused some of them by name. */
class RefusedKeys extends Error {}

function nextDue(db: Db, busy: Iterable<string>) {
  const skip = [...busy];
  return db
    .select({
      target: vercelTargets,
      link: vercelLinks,
      conn: vercelConnections,
      orgId: projects.orgId,
      projectSlug: projects.slug,
      envSlug: environments.slug,
    })
    .from(vercelTargets)
    .innerJoin(vercelLinks, eq(vercelLinks.projectId, vercelTargets.projectId))
    .innerJoin(vercelConnections, eq(vercelConnections.id, vercelLinks.connectionId))
    .innerJoin(projects, eq(projects.id, vercelLinks.projectId))
    .innerJoin(environments, eq(environments.id, vercelTargets.environmentId))
    .where(
      and(
        or(ne(vercelTargets.syncedRevision, environments.revision), ne(vercelTargets.skipped, [])),
        or(isNull(vercelTargets.nextAttemptAt), lte(vercelTargets.nextAttemptAt, new Date())),
        isNull(vercelConnections.brokenAt),
        isNull(projects.deletedAt),
        skip.length ? notInArray(vercelTargets.projectId, skip) : undefined,
      ),
    )
    .orderBy(asc(vercelTargets.nextAttemptAt), asc(vercelTargets.projectId))
    .limit(1)
    .get();
}

type Due = NonNullable<ReturnType<typeof nextDue>>;

/**
 * Keeps Vercel the same as hush. Every write to an environment raises its revision, and a target is due while the
 * revision it last sent differs. So nothing is lost if hush restarts or Vercel is down: the next pass picks it up.
 */
export function createVercelSync(deps: { db: Db; vault: Vault; client: VercelClient; log: Logger; alerts: Alerts }) {
  const { db, vault, client, log, alerts } = deps;

  const rowOf = (due: Due) =>
    and(eq(vercelTargets.projectId, due.target.projectId), eq(vercelTargets.target, due.target.target));

  /** False once someone unlinked the project or chose another environment while Vercel was answering. */
  function stillWanted(due: Due): boolean {
    const row = db
      .select({
        env: vercelTargets.environmentId,
        vercelId: vercelLinks.vercelProjectId,
        broken: vercelConnections.brokenAt,
      })
      .from(vercelTargets)
      .innerJoin(vercelLinks, eq(vercelLinks.projectId, vercelTargets.projectId))
      .innerJoin(vercelConnections, eq(vercelConnections.id, vercelLinks.connectionId))
      .where(rowOf(due))
      .get();
    return row?.env === due.target.environmentId && row.vercelId === due.link.vercelProjectId && !row.broken;
  }

  async function sync(due: Due): Promise<void> {
    const { target, projectId, environmentId } = due.target;
    const to: Installation = { installationId: due.conn.installationId, teamId: due.conn.teamId };
    const vercelId = due.link.vercelProjectId;
    const existing = await client.listEnv(to, vercelId, target);
    const pushed = new Map(
      db
        .select({ key: vercelVars.key, version: vercelVars.version, secretId: vercelVars.secretId })
        .from(vercelVars)
        .where(and(eq(vercelVars.projectId, projectId), eq(vercelVars.target, target)))
        .all()
        .map((v) => [v.key, v] as const),
    );

    // What hush sent before it was connected again carries the id of the old installation.
    const own = (item: VercelEnvItem) => item.configurationId === due.conn.installationId || pushed.has(item.key);
    const ref = { orgId: due.orgId, projectId, environmentId };
    // The callback has no `await`, so revision and values belong together.
    const read = await readEnvironment(db, vault, ref, (kr) => {
      const env = db
        .select({ n: environments.revision })
        .from(environments)
        .where(eq(environments.id, environmentId))
        .get();
      const rows = liveSecrets(db, ref);
      const plan = planVercelPush(
        rows.map((r) => r.key),
        existing,
        target,
        own,
      );
      const send = new Set([
        ...plan.create,
        ...plan.update.filter((k) => {
          const row = rows.find((r) => r.key === k);
          return !row || pushed.get(k)?.version !== row.row.version || !sameSecret(row, pushed.get(k));
        }),
      ]);
      return {
        revision: env?.n,
        rows: new Map(rows.map((r) => [r.key, r] as const)),
        skipped: plan.blocked,
        values: rows.filter((r) => send.has(r.key)).map((r): [string, string] => [r.key, openLive(r, kr)]),
      };
    });
    if (read.revision === undefined || !stillWanted(due)) return;

    const sent: string[] = [];
    const removed: string[] = [];
    try {
      const refused = await client.saveEnv(to, vercelId, target, read.values, (keys) => {
        sent.push(...keys);
        if (!stillWanted(due)) return false;
        for (const key of keys) {
          const row = read.rows.get(key)?.row;
          const set = { version: row?.version ?? 0, secretId: row?.id ?? null };
          db.insert(vercelVars)
            .values({ projectId, target, key, ...set })
            .onConflictDoUpdate({ target: [vercelVars.projectId, vercelVars.target, vercelVars.key], set })
            .run();
        }
        return true;
      });
      for (const key of pushed.keys()) {
        if (read.rows.has(key)) continue;
        if (!stillWanted(due)) return;
        for (const item of existing.filter((i) => i.key === key && removable(i, target))) {
          if (item.id) await client.removeEnv(to, vercelId, item.id);
        }
        db.delete(vercelVars)
          .where(and(eq(vercelVars.projectId, projectId), eq(vercelVars.target, target), eq(vercelVars.key, key)))
          .run();
        removed.push(key);
      }
      const kept = refused.filter((r) => r.code === "ENV_CONFLICT").map((r) => ({ key: r.key, reason: VERCEL_KEPT }));
      const wrong = refused.filter((r) => r.code !== "ENV_CONFLICT");
      if (wrong.length > 0) {
        const names = wrong.slice(0, 3).map((r) => `${r.key} (${r.code})`);
        const more = wrong.length > 3 ? ` and ${wrong.length - 3} more` : "";
        throw new RefusedKeys(`Vercel refused ${names.join(", ")}${more}.`);
      }
      const skipped: VercelSkippedKey[] = [...read.skipped, ...kept].sort((a, b) => (a.key < b.key ? -1 : 1));
      if (stillWanted(due)) {
        db.update(vercelTargets)
          .set({
            syncedRevision: read.revision,
            syncedAt: new Date(),
            error: null,
            skipped,
            attempts: 0,
            nextAttemptAt: skipped.length > 0 ? new Date(Date.now() + RECHECK_MINUTES * 60_000) : null,
          })
          .where(rowOf(due))
          .run();
      }
    } finally {
      // Sending the same value once more changes nothing for the site.
      const same = (key: string) => {
        const [before, now] = [pushed.get(key), read.rows.get(key)];
        return now !== undefined && Math.abs(before?.version ?? 0) === now.row.version && sameSecret(now, before);
      };
      if (removed.length > 0 || !sent.every(same)) {
        db.update(vercelTargets).set({ changedAt: new Date() }).where(rowOf(due)).run();
      }
      if (sent.length > 0 || removed.length > 0) {
        const live = sent.flatMap((key) => read.rows.get(key) ?? []);
        const shared = live.flatMap((l) => (l.link ? [l.key] : []));
        const row: AuditRowInput = {
          orgId: due.orgId,
          actorType: "system",
          actorName: "Vercel sync",
          action: "vercel.sync",
          projectId,
          environmentId,
          projectSlug: due.projectSlug,
          environmentSlug: due.envSlug,
          metadata: {
            vercelProject: due.link.vercelProjectName,
            target,
            sent,
            removed,
            ...(shared.length > 0 ? { shared } : {}),
          },
          shared: sharedReads(live),
        };
        db.transaction((tx) => writeAuditRow(tx, row));
      }
    }
  }

  function failed(due: Due, e: unknown): void {
    const { attempts } = due.target;
    const gone = e instanceof VercelError && e.gone;
    const message =
      e instanceof VercelError
        ? explainVercelError(e)
        : e instanceof RefusedKeys
          ? e.message
          : e instanceof KeyServiceError
            ? "hush couldn't unlock the secrets."
            : "Something went wrong in hush.";
    log.warn("vercel_sync_failed", {
      projectId: due.target.projectId,
      target: due.target.target,
      attempt: attempts + 1,
      err: e instanceof VercelError ? `${e.status} ${e.code}` : e instanceof Error ? e.name : "error",
    });
    if (!stillWanted(due)) return;
    const minutes = RETRY_MINUTES[Math.min(attempts, RETRY_MINUTES.length - 1)] ?? 360;
    db.update(vercelTargets)
      .set({ error: message, attempts: attempts + 1, nextAttemptAt: new Date(Date.now() + minutes * 60_000) })
      .where(rowOf(due))
      .run();
    if (gone) markBroken(due.conn.id);
    else if (attempts + 1 === EMAIL_AT_ATTEMPT && due.conn.userId) {
      alerts.vercelFailed(due.conn.userId, due.target.projectId, due.projectSlug);
    }
  }

  /** Links stay, so connecting the same team again picks up where it stopped. */
  function markBroken(connectionId: string): void {
    const conn = db
      .update(vercelConnections)
      .set({ brokenAt: new Date() })
      .where(and(eq(vercelConnections.id, connectionId), isNull(vercelConnections.brokenAt)))
      .returning()
      .get();
    if (!conn) return;
    client.forget(conn.installationId);
    writeAuditRow(db, {
      orgId: conn.orgId,
      actorType: "system",
      actorName: "Vercel",
      action: "vercel.disconnect",
      metadata: { team: conn.teamName, by: "Vercel" },
    });
    if (conn.userId) alerts.vercelLost(conn.userId, conn.id, conn.teamName);
  }

  /** Projects being handled now. One project is never handled twice at the same time. */
  const busy = new Set<string>();
  const jobs = new Set<Promise<void>>();

  function pump(): void {
    while (busy.size < PARALLEL_PROJECTS) {
      const due = nextDue(db, busy);
      if (!due) return;
      const id = due.target.projectId;
      busy.add(id);
      const job: Promise<void> = sync(due)
        .catch((e) => failed(due, e))
        .then(
          () => {
            busy.delete(id);
            pump();
          },
          (e) => {
            busy.delete(id);
            crashed(e);
          },
        )
        .finally(() => jobs.delete(job));
      jobs.add(job);
    }
  }

  const crashed = (e: unknown) => log.error("vercel_sync_crashed", { err: e instanceof Error ? e.name : "error" });

  /** Brings every due target up to date, and ends when nothing is left to do now. */
  async function run(): Promise<void> {
    if (await vault.isLocked()) return;
    pump();
    while (jobs.size > 0) await Promise.all(jobs);
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const start = () => void run().catch(crashed);

  return {
    run,
    markBroken,

    /** After a change. A person is probably waiting, so a pause from earlier failures ends. */
    wake(projectId?: string): void {
      if (projectId) {
        const hit = db
          .update(vercelTargets)
          .set({ nextAttemptAt: null })
          .where(eq(vercelTargets.projectId, projectId))
          .returning({ target: vercelTargets.target })
          .all();
        if (hit.length === 0) return;
      }
      timer ??= setTimeout(() => {
        timer = undefined;
        start();
      }, SETTLE_MS);
      timer.unref();
    },

    /** Tries what waits in one project now, also keys Vercel kept. False when that did not finish in time. */
    async settle(projectId: string): Promise<boolean> {
      const mine = eq(vercelTargets.projectId, projectId);
      db.update(vercelTargets).set({ nextAttemptAt: null }).where(mine).run();
      await Promise.race([run(), Bun.sleep(SETTLE_LIMIT_MS)]);
      const rows = db.select().from(vercelTargets).where(mine).all();
      return !busy.has(projectId) && !rows.some((r) => r.skipped.length > 0 && r.nextAttemptAt === null);
    },

    schedule(): void {
      start();
      setInterval(start, SWEEP_MS).unref();
    },
  };
}

/** Rows from before shared keys don't say which secret was sent. It was one of the environment's own. */
const sameSecret = (now: LiveSecret, sent: { secretId: string | null } | undefined) =>
  sent?.secretId ? sent.secretId === now.row.id : !now.link;

/** Of the variables hush sent, only one that still belongs to this target alone. */
function removable(item: VercelEnvItem, target: string): boolean {
  const targets = vercelTargetsOf(item);
  return targets.length === 1 && targets[0] === target && !item.gitBranch && !item.customEnvironmentIds?.length;
}
