import {
  askKeysSchema,
  fillKeyRequestSchema,
  type KeyRequestCreated,
  type KeyRequestOpened,
  type KeyRequestsResponse,
  keyRequestContext,
  keyRequestValuesSchema,
  LIMITS,
  openKeyRequestSchema,
} from "@hush/shared";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { authorize } from "../auth/policy";
import type { Config } from "../config";
import type { AppEnv } from "../context";
import type { Vault } from "../crypto/vault";
import type { Db } from "../db/client";
import { errorResponse, HttpError, notFound } from "../errors";
import type { Logger } from "../log";
import { TokenBucketLimiter } from "../middleware/rateLimit";
import type { Alerts } from "../services/alerts";
import { audit, type DbOrTx, writeAuditRow } from "../services/audit";
import {
  closeKeyRequest,
  createKeyRequest,
  findKeyRequest,
  listKeyRequests,
  markOpened,
  readLink,
} from "../services/key-requests";
import type { SealKeys } from "../services/seal-keys";
import { batchSecrets } from "../services/secrets";
import { requireSession } from "./session";
import { parseBody, parseJson } from "./validate";

/** Mounted at `/v1/orgs/:org/projects/:project/envs/:env/key-requests`. Only a signed-in person makes and ends links. */
export function keyRequestRoutes(db: Db, config: Pick<Config, "uiOrigin">) {
  const app = new Hono<AppEnv>();
  const where = (c: Context<AppEnv>, action: "secret.list" | "secret.write") => {
    const org = c.get("org");
    const ref = { orgId: org.id, projectId: c.get("project").id, environmentId: c.get("environment").id };
    authorize(c.get("principal"), action, ref, org.role);
    return { ref, slugs: { projectSlug: c.get("project").slug, environmentSlug: c.get("environment").slug } };
  };

  app.get("/", (c) => {
    const { ref } = where(c, "secret.list");
    return c.json({ requests: listKeyRequests(db, ref) } satisfies KeyRequestsResponse);
  });

  app.post("/", async (c) => {
    const { userId } = requireSession(c);
    const { ref, slugs } = where(c, "secret.write");
    const { keys } = await parseJson(c, askKeysSchema);
    const { id, secret, expiresAt } = createKeyRequest(db, ref, keys, userId, (tx, target) =>
      audit(tx, c, "keys.ask", { ...ref, ...slugs, target, metadata: { keys } }),
    );
    const body: KeyRequestCreated = {
      id,
      url: `${config.uiOrigin}/send#${secret}`,
      expiresAt: expiresAt.toISOString(),
    };
    c.header("Cache-Control", "private, no-store");
    return c.json(body, 201);
  });

  app.delete("/:id", (c) => {
    requireSession(c);
    const { ref, slugs } = where(c, "secret.write");
    const { id, keys } = findKeyRequest(db, ref, c.req.param("id"));
    db.transaction((tx) => {
      closeKeyRequest(tx, id, "cancelled");
      audit(tx, c, "keys.ask_cancel", { ...ref, ...slugs, target: id, metadata: { keys } });
    });
    return c.body(null, 204);
  });

  return app;
}

/** What the page behind a link calls, for people without an account. Mounted at `/key-requests`, only for our web server. */
export function publicKeyRequestRoutes(deps: {
  db: Db;
  vault: Vault;
  sealKeys: SealKeys;
  alerts: Alerts;
  log: Logger;
  onFilled: (projectId: string) => void;
}) {
  const { db, vault, sealKeys, alerts, log } = deps;
  const app = new Hono<AppEnv>();
  const opens = new TokenBucketLimiter(60, 600);
  const answers = new TokenBucketLimiter(20, 600);

  app.use(async (c, next) => {
    if (!c.get("proxyTrusted")) throw notFound();
    const slot = (c.req.path.endsWith("/open") ? opens : answers).consume(c.get("clientIp") || "unknown");
    if (!slot.allowed) {
      throw new HttpError(429, "rate_limited", "Too many requests.", undefined, slot.retryAfterSeconds);
    }
    await next();
  });
  app.use(
    bodyLimit({
      maxSize: LIMITS.sealedBodyMaxBytes,
      onError: (c) => errorResponse(c, 400, "validation_failed", "That is more than 1 MB. Send it another way."),
    }),
  );

  const record = (
    tx: DbOrTx,
    c: Context<AppEnv>,
    action: "keys.ask_open" | "keys.ask_fill" | "keys.ask_report",
    { request, ref, project, env }: ReturnType<typeof readLink>,
    keys: string[],
  ) =>
    writeAuditRow(tx, {
      ...ref,
      actorType: "anonymous",
      actorName: "Someone with the link",
      action,
      projectSlug: project.slug,
      environmentSlug: env,
      target: request.id,
      ip: c.get("clientIp") || null,
      userAgent: c.req.header("user-agent") ?? null,
      requestId: c.get("requestId"),
      metadata: { keys },
    });

  app.post("/open", async (c) => {
    const { secret } = await parseJson(c, openKeyRequestSchema);
    const link = readLink(db, secret);
    db.transaction((tx) => {
      if (markOpened(tx, link.request.id)) record(tx, c, "keys.ask_open", link, link.keys);
    });
    const body: KeyRequestOpened = {
      id: link.request.id,
      from: link.email,
      project: link.project.name,
      env: link.env,
      keys: link.keys,
      expiresAt: link.request.expiresAt.toISOString(),
      publicKey: await sealKeys.publicKey(),
    };
    c.header("Cache-Control", "private, no-store");
    return c.json(body);
  });

  app.post("/fill", async (c) => {
    const { secret, sealed } = await parseJson(c, fillKeyRequestSchema);
    const link = readLink(db, secret);
    const { request, ref, role } = link;
    // A link can do no more than the person who made it can do now.
    authorize({ kind: "session", userId: request.createdBy, sessionId: "" }, "secret.write", ref, role);
    const text = await sealKeys.open(sealed, keyRequestContext(request.id)).catch(() => {
      throw new HttpError(400, "validation_failed", "The connection was interrupted. Nothing was sent. Try again.");
    });
    const { values } = parseBody(text, keyRequestValuesSchema);
    if (Object.keys(values).some((key) => !request.keys.includes(key))) {
      throw new HttpError(400, "validation_failed", "This link doesn't ask for that key.");
    }
    const actor = { type: "system", id: request.id, name: "Key link" } as const;
    const { created } = await vault.write(ref, (kr) =>
      batchSecrets(db, kr, ref, { upsert: values, delete: [], createOnly: true }, actor, (tx, out) => {
        closeKeyRequest(tx, request.id, "filled");
        record(tx, c, "keys.ask_fill", link, out.created);
      }),
    );
    deps.onFilled(ref.projectId);
    alerts.keysArrived(c, request.createdBy, request.id, { project: link.project.name, count: created.length });
    return c.body(null, 204);
  });

  app.post("/report", async (c) => {
    const { secret } = await parseJson(c, openKeyRequestSchema);
    const link = readLink(db, secret);
    db.transaction((tx) => {
      closeKeyRequest(tx, link.request.id, "reported");
      record(tx, c, "keys.ask_report", link, link.keys);
    });
    // For whoever runs this hush: the only one who can look into the account.
    log.warn("key_request_reported", { requestId: link.request.id, userId: link.request.createdBy });
    return c.body(null, 204);
  });

  return app;
}
