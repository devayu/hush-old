import { createHash, randomBytes } from "node:crypto";
import {
  completeVercelSchema,
  confirmSchema,
  importVercelSchema,
  linkVercelSchema,
  planVercelPush,
  type Role,
  updateVercelSchema,
  VERCEL_TARGETS,
  type VercelDeployResponse,
  type VercelImportResponse,
  type VercelLinkState,
  type VercelPlanResponse,
  type VercelProjectsResponse,
  type VercelStatusResponse,
  type VercelTarget,
} from "@hush/shared";
import { and, eq, isNull } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Auth } from "../auth/better-auth";
import { authorize } from "../auth/policy";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import {
  environments,
  orgMembers,
  orgs,
  secrets,
  vercelConnections,
  vercelLinks,
  vercelVars,
  verification,
} from "../db/schema";
import { errorResponse, HttpError, notFound } from "../errors";
import { newId } from "../ids";
import type { Logger } from "../log";
import { audit, writeAuditRow } from "../services/audit";
import type { Vercel } from "../vercel";
import { explainVercelError, VercelError } from "../vercel/client";
import { checkDeploy } from "../vercel/deploy";
import {
  adopt,
  type Connection,
  connectionOf,
  linkStates,
  resetTargets,
  setLink,
  type WriteAudit,
} from "../vercel/links";
import { parseJson } from "./validate";

/** Vercel accepts the code for this long. */
const CONNECT_MS = 30 * 60_000;

const conflict = (message: string) => new HttpError(409, "conflict", message);
const stateId = (userId: string) => `vercel-connect-${userId}`;
const hash = (state: string) => createHash("sha256").update(state).digest("hex");

/** A person is waiting, so say what Vercel said. It is not a fault of hush's own, which 5xx would mean. */
async function asking<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (e) {
    if (e instanceof VercelError) throw conflict(explainVercelError(e));
    throw e;
  }
}

/** Where secrets go is decided by a signed-in person. A token never can, whatever its scope. */
function requireManager(c: Context<AppEnv>, org: { id: string; role: Role }): string {
  const p = c.get("principal");
  if (p.kind !== "session") throw new HttpError(403, "forbidden", "Sign in to the dashboard to do that.");
  authorize(p, "vercel.manage", { orgId: org.id }, org.role);
  return p.userId;
}

function requireConnection(db: Db, orgId: string): Connection {
  const conn = connectionOf(db, orgId);
  if (!conn) throw conflict("Connect Vercel first.");
  if (conn.brokenAt) throw conflict("Vercel no longer lets hush in. Connect Vercel again.");
  return conn;
}

const byPerson =
  (c: Context<AppEnv>): WriteAudit =>
  (tx, { action, ...fields }) =>
    audit(tx, c, action, fields);

const byVercel: WriteAudit = (tx, row) => writeAuditRow(tx, { ...row, actorType: "system", actorName: "Vercel" });

/** Mounted at `/v1/orgs/:org/vercel`. */
export function vercelRoutes(db: Db, { confirm }: Pick<Auth, "confirm">, { client, sync }: Vercel) {
  const app = new Hono<AppEnv>();

  app.get("/", (c) => {
    const org = c.get("org");
    const principal = c.get("principal");
    authorize(principal, "project.read", { orgId: org.id }, org.role);
    if (principal.kind !== "session") throw new HttpError(403, "forbidden", "Sign in to the dashboard to do that.");
    const conn = connectionOf(db, org.id);
    const body: VercelStatusResponse = {
      connection: conn
        ? {
            team: conn.teamName,
            connectedAt: conn.createdAt.toISOString(),
            broken: conn.brokenAt !== null,
            addNew: conn.addNew,
          }
        : null,
      links: linkStates(db, org.id),
    };
    return c.json(body);
  });

  /** Starts an installation. Vercel hands `state` back, which ties the answer to this person and org. */
  app.post("/connect", async (c) => {
    const org = c.get("org");
    const userId = requireManager(c, org);
    await confirm.check(userId, await parseJson(c, confirmSchema));
    const state = randomBytes(32).toString("base64url");
    const now = new Date();
    db.transaction((tx) => {
      tx.delete(verification)
        .where(eq(verification.identifier, stateId(userId)))
        .run();
      tx.insert(verification)
        .values({
          id: newId(),
          identifier: stateId(userId),
          value: `${hash(state)}:${org.id}`,
          expiresAt: new Date(now.getTime() + CONNECT_MS),
          createdAt: now,
          updatedAt: now,
        })
        .run();
    });
    c.header("Cache-Control", "private, no-store");
    return c.json({ url: client.installUrl(state) });
  });

  app.patch("/", async (c) => {
    const org = c.get("org");
    requireManager(c, org);
    const { addNew } = await parseJson(c, updateVercelSchema);
    const conn = connectionOf(db, org.id);
    if (!conn) throw conflict("Connect Vercel first.");
    db.update(vercelConnections).set({ addNew }).where(eq(vercelConnections.id, conn.id)).run();
    return c.body(null, 204);
  });

  /** Variables already in Vercel stay there, so no site breaks. */
  app.delete("/", (c) => {
    const org = c.get("org");
    requireManager(c, org);
    const conn = connectionOf(db, org.id);
    if (!conn) throw conflict("Vercel isn't connected.");
    db.transaction((tx) => {
      tx.delete(vercelConnections).where(eq(vercelConnections.id, conn.id)).run();
      audit(tx, c, "vercel.disconnect", { orgId: org.id, metadata: { team: conn.teamName } });
    });
    client.forget(conn.installationId);
    return c.body(null, 204);
  });

  app.get("/projects", async (c) => {
    const org = c.get("org");
    requireManager(c, org);
    const body: VercelProjectsResponse = await asking(client.projects(requireConnection(db, org.id)));
    return c.json(body);
  });

  app.post("/import", async (c) => {
    const org = c.get("org");
    requireManager(c, org);
    const wanted = new Set((await parseJson(c, importVercelSchema)).projects);
    const conn = requireConnection(db, org.id);
    const { projects } = await asking(client.projects(conn));
    // Only what Vercel itself lists. The connection may have ended while it answered.
    if (requireConnection(db, org.id).id !== conn.id) throw conflict("Vercel was connected again. Try once more.");
    const body: VercelImportResponse = { added: [], taken: [] };
    for (const project of projects.filter((p) => wanted.has(p.id))) {
      const result = adopt(db, conn, project, byPerson(c));
      if (result !== "linked") body[result].push(project.name);
    }
    sync.wake();
    return c.json(body);
  });

  /** Sends every linked project again, also over values someone changed in Vercel. */
  app.post("/sync", (c) => {
    const org = c.get("org");
    requireManager(c, org);
    const conn = requireConnection(db, org.id);
    resetLinks(db, conn.id);
    sync.wake();
    return c.body(null, 204);
  });

  return app;
}

function resetLinks(db: Db, connectionId: string): void {
  const links = db
    .select({ id: vercelLinks.projectId })
    .from(vercelLinks)
    .where(eq(vercelLinks.connectionId, connectionId))
    .all();
  resetTargets(
    db,
    links.map((l) => l.id),
  );
}

/** Mounted at `/v1/orgs/:org/projects/:project/vercel`. */
export function projectVercelRoutes(db: Db, { client, sync }: Vercel) {
  const app = new Hono<AppEnv>();

  app.put("/", async (c) => {
    const org = c.get("org");
    const project = c.get("project");
    requireManager(c, org);
    const input = await parseJson(c, linkVercelSchema);
    const conn = requireConnection(db, org.id);
    const all = db.select().from(environments).where(eq(environments.projectId, project.id)).all();
    const envOf = (target: VercelTarget) => {
      const slug = input.targets[target];
      if (!slug) return null;
      const env = all.find((e) => e.slug === slug);
      if (!env) throw new HttpError(400, "validation_failed", `This project has no environment "${slug}".`);
      return env;
    };
    const envs = { production: envOf("production"), preview: envOf("preview"), development: envOf("development") };
    const vercel = await asking(client.project(conn, input.vercelProject));

    if (input.dryRun) {
      const body: VercelPlanResponse = { targets: [] };
      const sent = db
        .select({ target: vercelVars.target, key: vercelVars.key })
        .from(vercelVars)
        .innerJoin(vercelLinks, eq(vercelLinks.projectId, vercelVars.projectId))
        .where(and(eq(vercelVars.projectId, project.id), eq(vercelLinks.vercelProjectId, vercel.id)))
        .all();
      for (const target of VERCEL_TARGETS) {
        const env = envs[target];
        if (!env) continue;
        const existing = await asking(client.listEnv(conn, vercel.id, target));
        const keys = db.select({ key: secrets.key }).from(secrets).where(eq(secrets.environmentId, env.id)).all();
        const mine = (key: string) => sent.some((v) => v.target === target && v.key === key);
        const plan = planVercelPush(
          keys.map((k) => k.key),
          existing,
          target,
          (item) => item.configurationId === conn.installationId || mine(item.key),
        );
        body.targets.push({
          target,
          env: env.slug,
          create: plan.create,
          // What hush put there itself is not a loss.
          update: plan.update.filter((key) => !mine(key)),
          skipped: plan.blocked,
        });
      }
      return c.json(body);
    }

    if (requireConnection(db, org.id).id !== conn.id) throw conflict("Vercel was connected again. Try once more.");
    setLink(db, conn, project, vercel, envs, byPerson(c));
    sync.wake(project.id);
    return c.json(linkStates(db, org.id, project.id)[0] as VercelLinkState);
  });

  const linkOf = (projectId: string) => {
    const link = db.select().from(vercelLinks).where(eq(vercelLinks.projectId, projectId)).get();
    if (!link) throw conflict("This project isn't linked to Vercel.");
    return link;
  };

  /** Whether the live site already uses what hush sent. */
  app.get("/deployment", async (c) => {
    const org = c.get("org");
    requireManager(c, org);
    const link = linkOf(c.get("project").id);
    const { state } = await asking(checkDeploy(db, client, requireConnection(db, org.id), link));
    return c.json({ state } satisfies VercelDeployResponse);
  });

  app.post("/redeploy", async (c) => {
    const org = c.get("org");
    const project = c.get("project");
    requireManager(c, org);
    const link = linkOf(project.id);
    const conn = requireConnection(db, org.id);
    // Someone may just have deleted a key in Vercel to make room for the one from hush. Never build in between.
    const settled = await sync.settle(project.id);
    const target = linkStates(db, org.id, project.id)[0]?.targets.find((t) => t.target === "production");
    if (!settled || target?.status !== "ok")
      throw conflict("hush is still sending secrets to Vercel. Try again in a moment.");
    const now = await asking(checkDeploy(db, client, conn, link));
    // Two people, or two clicks, make one build.
    if (now.state === "live" || now.state === "building") {
      return c.json({ state: now.state } satisfies VercelDeployResponse);
    }
    if (!now.live) throw conflict("This project has never been deployed. Deploy it once in Vercel.");
    await asking(client.redeploy(conn, now.name, now.live.id));
    audit(db, c, "vercel.redeploy", {
      orgId: org.id,
      projectId: project.id,
      projectSlug: project.slug,
      metadata: { vercelProject: link.vercelProjectName },
    });
    return c.json({ state: "building" } satisfies VercelDeployResponse);
  });

  app.delete("/", (c) => {
    const org = c.get("org");
    const project = c.get("project");
    requireManager(c, org);
    db.transaction((tx) => {
      const link = tx.delete(vercelLinks).where(eq(vercelLinks.projectId, project.id)).returning().get();
      if (!link) throw conflict("This project isn't linked to Vercel.");
      audit(tx, c, "vercel.unlink", {
        orgId: org.id,
        projectId: project.id,
        projectSlug: project.slug,
        metadata: { vercelProject: link.vercelProjectName },
      });
    });
    return c.body(null, 204);
  });

  return app;
}

/** POST /v1/vercel/complete: finishes what `/connect` started, with what Vercel put in the callback address. */
export function vercelCompleteRoutes(
  db: Db,
  { alerts }: Pick<Auth, "alerts">,
  { client, sync }: Vercel,
  redirectUri: string,
) {
  const app = new Hono<AppEnv>();
  const expired = () => conflict("This link from Vercel has expired. Start again from hush.");

  app.post("/vercel/complete", async (c) => {
    const p = c.get("principal");
    if (p.kind !== "session") throw new HttpError(403, "forbidden", "Sign in to the dashboard to do that.");
    const { code, state } = await parseJson(c, completeVercelSchema);
    // Works once, and only for the person who started it.
    const started = db
      .delete(verification)
      .where(and(eq(verification.identifier, stateId(p.userId))))
      .returning()
      .get();
    const [known, orgId = ""] = started?.value.split(":") ?? [];
    if (!started || known !== hash(state) || started.expiresAt.getTime() <= Date.now()) throw expired();
    const org = db
      .select({ id: orgs.id, slug: orgs.slug, role: orgMembers.role })
      .from(orgs)
      .innerJoin(orgMembers, and(eq(orgMembers.orgId, orgs.id), eq(orgMembers.userId, p.userId)))
      .where(and(eq(orgs.id, orgId), isNull(orgs.deletedAt)))
      .get();
    if (!org) throw notFound();
    requireManager(c, { id: org.id, role: org.role as Role });

    const found = await asking(client.exchange(code, redirectUri));
    const teamName = await asking(client.teamName(found));
    db.transaction((tx) => {
      const taken = tx
        .select({ orgId: vercelConnections.orgId })
        .from(vercelConnections)
        .where(eq(vercelConnections.installationId, found.installationId))
        .get();
      if (taken && taken.orgId !== org.id) throw conflict("This Vercel team is connected to another hush account.");
      const current = connectionOf(tx, org.id);
      const same =
        current?.teamId === found.teamId && (found.teamId !== null || current.vercelUserId === found.vercelUserId);
      if (current && !same) {
        if (!current.brokenAt) {
          throw conflict(`hush is connected to ${current.teamName}. Disconnect it first, then connect ${teamName}.`);
        }
        tx.delete(vercelConnections).where(eq(vercelConnections.id, current.id)).run();
      }
      const fields = { ...found, teamName, userId: p.userId, createdAt: new Date(), brokenAt: null };
      if (current && same) {
        tx.update(vercelConnections).set(fields).where(eq(vercelConnections.id, current.id)).run();
      } else {
        tx.insert(vercelConnections)
          .values({ id: newId(), orgId: org.id, ...fields })
          .run();
      }
      audit(tx, c, "vercel.connect", { orgId: org.id, metadata: { team: teamName } });
    });
    // A new installation may have taken the old one's variables with it.
    const conn = connectionOf(db, org.id);
    if (conn) resetLinks(db, conn.id);
    alerts.vercelConnected(c, p.userId, teamName);
    sync.wake();
    return c.json({ org: org.slug });
  });

  return app;
}

type Webhook = {
  type?: unknown;
  payload?: {
    team?: { id?: unknown } | null;
    user?: { id?: unknown } | null;
    project?: { id?: unknown; name?: unknown };
    configuration?: { id?: unknown };
    projectId?: unknown;
  };
};

const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** POST /vercel/webhook (public): Vercel tells hush about projects. Signed with the integration's secret. */
export function vercelWebhookRoutes(db: Db, { client, sync }: Vercel, log: Logger) {
  const app = new Hono<AppEnv>();
  const limit = bodyLimit({
    maxSize: 262_144,
    onError: (c) => errorResponse(c, 400, "validation_failed", "Request body is too large."),
  });

  app.post("/vercel/webhook", limit, async (c) => {
    const raw = new Uint8Array(await c.req.arrayBuffer());
    if (!client.verifyWebhook(raw, c.req.header("x-vercel-signature"))) {
      throw new HttpError(401, "unauthenticated", "Invalid signature.");
    }
    let event: Webhook | null;
    try {
      event = JSON.parse(new TextDecoder().decode(raw)) as Webhook | null;
    } catch {
      throw new HttpError(400, "validation_failed", "Invalid JSON body.");
    }
    const { team, user, project, configuration, projectId: ofVariable } = event?.payload ?? {};

    if (event?.type === "integration-configuration.removed") {
      const id = text(configuration?.id);
      const conn = id
        ? db.select().from(vercelConnections).where(eq(vercelConnections.installationId, id)).get()
        : undefined;
      if (conn) sync.markBroken(conn.id);
      return c.body(null, 204);
    }

    const projectId = text(project?.id) ?? text(ofVariable);
    const teamId = text(team?.id);
    const userId = text(user?.id);
    if (!projectId || (!teamId && !userId)) return c.body(null, 204);
    const account = teamId
      ? eq(vercelConnections.teamId, teamId)
      : and(isNull(vercelConnections.teamId), eq(vercelConnections.vercelUserId, userId ?? ""));
    const connections = db
      .select()
      .from(vercelConnections)
      .where(and(account, isNull(vercelConnections.brokenAt)))
      .all();
    for (const conn of connections) handle(conn, event?.type, projectId, text(project?.name));
    return c.body(null, 204);
  });

  function handle(conn: Connection, type: unknown, projectId: string, name: string | null): void {
    const link = and(eq(vercelLinks.connectionId, conn.id), eq(vercelLinks.vercelProjectId, projectId));
    if (type === "project.created" && conn.addNew && name) {
      try {
        const result = adopt(db, conn, { id: projectId, name }, byVercel);
        log.info("vercel_project_added", { orgId: conn.orgId, result });
      } catch (e) {
        // No room for another project. Trying again later would not help, so Vercel must not retry.
        if (!(e instanceof HttpError)) throw e;
        log.warn("vercel_project_not_added", { orgId: conn.orgId, code: e.code });
      }
      sync.wake();
    } else if (type === "project.env-variable.deleted") {
      // It may have been in the way of one of hush's.
      const linked = db.select({ id: vercelLinks.projectId }).from(vercelLinks).where(link).get();
      if (linked) sync.wake(linked.id);
    } else if (type === "project.renamed" && name) {
      db.update(vercelLinks).set({ vercelProjectName: name }).where(link).run();
    } else if (type === "project.removed") {
      db.transaction((tx) => {
        const gone = tx.delete(vercelLinks).where(link).returning().get();
        if (!gone) return;
        byVercel(tx, {
          action: "vercel.unlink",
          orgId: conn.orgId,
          projectId: gone.projectId,
          metadata: { vercelProject: gone.vercelProjectName },
        });
      });
    }
  }

  return app;
}
