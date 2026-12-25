import { LIMITS, type SealKeyResponse } from "@hush/shared";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { AUTH_ROUTES, type Auth } from "./auth/better-auth";
import { authenticate } from "./auth/principal";
import { verifyWebSession } from "./auth/web-session";
import type { Config } from "./config";
import type { AppEnv } from "./context";
import { KeyServiceError } from "./crypto/kms";
import { masterKeys } from "./crypto/master";
import { createVault, type Vault } from "./crypto/vault";
import type { Db } from "./db/client";
import { errorBody, errorResponse, HttpError } from "./errors";
import { type Logger, silentLogger } from "./log";
import { clientIp } from "./middleware/clientIp";
import { proxyGate } from "./middleware/proxyGate";
import { principalRateLimit, TokenBucketLimiter } from "./middleware/rateLimit";
import { requestId } from "./middleware/requestId";
import { resolveEnv, resolveOrg, resolveProject } from "./middleware/resolve";
import { secureHeaders } from "./middleware/secureHeaders";
import { auditRoutes } from "./routes/audit";
import { authConfigRoutes } from "./routes/auth-config";
import { cliLoginRoutes, startCliLoginRoutes } from "./routes/cli-login";
import { envRoutes } from "./routes/envs";
import { exportRoutes } from "./routes/export";
import { healthRoutes } from "./routes/health";
import { keyRequestRoutes, publicKeyRequestRoutes } from "./routes/key-requests";
import { matrixRoutes } from "./routes/matrix";
import { meRoutes } from "./routes/me";
import { projectRoutes } from "./routes/projects";
import { secretRoutes } from "./routes/secrets";
import { sharedRoutes } from "./routes/shared";
import { tokenRoutes } from "./routes/tokens";
import { projectVercelRoutes, vercelCompleteRoutes, vercelRoutes, vercelWebhookRoutes } from "./routes/vercel";
import { createCliLogins } from "./services/cli-logins";
import { createReads } from "./services/reads";
import { createSealKeys } from "./services/seal-keys";
import type { OpenSecretFn } from "./services/secrets";
import { createVercel, type Vercel } from "./vercel";

export type AppDeps = {
  db: Db;
  auth: Auth;
  config: Config;
  vault?: Vault;
  log?: Logger;
  vercel?: Vercel;
  openSecret?: OpenSecretFn;
  rateLimits?: {
    failedToken?: TokenBucketLimiter;
    principal?: TokenBucketLimiter;
    /** Shared by a user's sessions and tokens. */
    account?: TokenBucketLimiter[];
  };
};

/**
 * Rewrites Better Auth's 429 and `user_disabled` 403 into our error shape;
 * every other response passes through untouched.
 */
async function normalizeAuthResponse(res: Response, requestId: string): Promise<Response> {
  if (res.status === 429) {
    const body = (await res.json().catch(() => null)) as { code?: string } | null;
    // The two-factor plugin locks sign-in codes for 15 minutes and sends no header for it.
    const fallback = body?.code === "ACCOUNT_TEMPORARILY_LOCKED" ? "900" : "60";
    const raw = res.headers.get("x-retry-after") ?? res.headers.get("retry-after") ?? fallback;
    const retryAfterSeconds = Math.max(1, Math.ceil(Number(raw) || 60));
    return new Response(
      JSON.stringify(errorBody("rate_limited", "Too many requests.", requestId, { retryAfterSeconds })),
      {
        status: 429,
        headers: {
          "content-type": "application/json",
          "retry-after": String(retryAfterSeconds),
          "x-retry-after": String(retryAfterSeconds),
          "x-request-id": requestId,
          "cache-control": "no-store",
        },
      },
    );
  }
  if (res.status === 403) {
    const body = (await res
      .clone()
      .json()
      .catch(() => null)) as { code?: string } | null;
    if (body?.code === "user_disabled" || body?.code === "USER_DISABLED") {
      return new Response(JSON.stringify(errorBody("user_disabled", "This account is disabled.", requestId)), {
        status: 403,
        headers: {
          "content-type": "application/json",
          "x-request-id": requestId,
          "cache-control": "no-store",
        },
      });
    }
  }
  return res;
}

export function createApp({
  db,
  auth,
  config,
  log = silentLogger,
  vault = createVault(db, masterKeys(config), log),
  vercel = createVercel({ db, vault, config, log, alerts: auth.alerts }),
  openSecret,
  rateLimits,
}: AppDeps): Hono<AppEnv> {
  const failedTokenLimiter = rateLimits?.failedToken ?? new TokenBucketLimiter(30, 60);
  const principalLimiter = rateLimits?.principal ?? new TokenBucketLimiter(600, 60);
  const accountLimiters = rateLimits?.account ?? [
    new TokenBucketLimiter(1200, 60),
    new TokenBucketLimiter(30_000, 86_400),
  ];
  void vault.isLocked();
  const startedAt = Date.now();

  const app = new Hono<AppEnv>();
  app.use(requestId);
  app.use(secureHeaders);
  app.use(clientIp(config.proxySecret, config.edgeIpHeader));
  app.use(async (c, next) => {
    const t0 = performance.now();
    await next();
    const p = c.get("principal");
    log.info("request", {
      reqId: c.get("requestId"),
      method: c.req.method,
      route: c.req.routePath,
      status: c.res.status,
      ms: Math.round(performance.now() - t0),
      principal: p?.kind ?? null,
      userId: p?.userId ?? null,
      tokenId: p?.kind === "token" ? p.tokenId : null,
      clientIp: c.get("clientIp"),
    });
  });

  app.route("/", healthRoutes({ db, vault, version: config.version, startedAt }));

  // Locked mode: everything except /healthz answers 503 kek_unavailable.
  app.use("*", async (c, next) => {
    if (await vault.isLocked())
      return errorResponse(c, 503, "kek_unavailable", "The API cannot decrypt secrets. Check the master key.");
    await next();
  });

  app.route("/", authConfigRoutes(db, config));
  if (vercel) app.route("/", vercelWebhookRoutes(db, vercel, log));
  const cliLogins = createCliLogins();
  app.route("/cli-login", startCliLoginRoutes(cliLogins, config));
  const sealKeys = createSealKeys();
  app.route(
    "/key-requests",
    publicKeyRequestRoutes({ db, vault, sealKeys, alerts: auth.alerts, log, onFilled: (id) => vercel?.sync.wake(id) }),
  );

  const authBody = bodyLimit({
    maxSize: 65_536,
    onError: (c) => errorResponse(c, 400, "validation_failed", "Request body is too large."),
  });
  app.on(["GET", "POST"], "/api/auth/*", authBody, proxyGate, async (c) => {
    const path = new URL(c.req.url).pathname.slice("/api/auth".length);
    if (!AUTH_ROUTES.has(`${c.req.method} ${path}`)) return errorResponse(c, 404, "not_found", "Not found.");
    return normalizeAuthResponse(await auth.handler(c.get("authRequest")), c.get("requestId"));
  });

  const reads = createReads(auth.alerts);
  const v1 = new Hono<AppEnv>();
  const v1Body = (maxSize: number) =>
    bodyLimit({
      maxSize,
      onError: (c) => errorResponse(c, 400, "validation_failed", "Request body is larger than 1 MiB."),
    });
  const [plainBody, sealedBody] = [v1Body(LIMITS.bodyMaxBytes), v1Body(LIMITS.sealedBodyMaxBytes)];
  // Only browsers send sealed bodies, and they never send this header.
  v1.use((c, next) => (c.req.header("authorization") ? plainBody : sealedBody)(c, next));
  v1.use(authenticate(db, (c) => verifyWebSession(c, auth, db), { failedTokenLimiter, alerts: auth.alerts }));
  v1.use(principalRateLimit(principalLimiter, accountLimiters));
  v1.route("/", meRoutes(db, auth, reads));
  v1.get("/seal-key", async (c) => c.json({ publicKey: await sealKeys.publicKey() } satisfies SealKeyResponse));
  v1.use("/orgs/:org/*", resolveOrg(db));
  v1.route("/", cliLoginRoutes(db, auth, cliLogins));
  v1.use("/orgs/:org/projects/:project/*", resolveProject(db));
  v1.use("/orgs/:org/projects/:project/envs/:env/*", resolveEnv(db));
  if (vercel) {
    v1.use("/orgs/:org/projects/:project/envs/*", async (c, next) => {
      await next();
      if (c.req.method === "GET" || !c.res.ok) return;
      const { id, kind } = c.get("project");
      // A shared key can reach any project of the org.
      vercel.sync.wake(kind === "shared" ? undefined : id);
    });
    v1.route("/", vercelCompleteRoutes(db, auth, vercel, `${config.uiOrigin}/vercel/callback`));
    v1.route("/orgs/:org/vercel", vercelRoutes(db, auth, vercel));
    v1.route("/orgs/:org/projects/:project/vercel", projectVercelRoutes(db, vercel));
  }
  v1.route("/orgs/:org/projects", projectRoutes(db));
  v1.route("/orgs/:org/projects/:project/matrix", matrixRoutes(db));
  v1.route("/orgs/:org/projects/:project/envs", envRoutes(db));
  v1.route("/orgs/:org/projects/:project/envs/:env", secretRoutes(db, vault, reads, sealKeys, openSecret));
  v1.route("/orgs/:org/projects/:project/envs/:env", exportRoutes(db, vault, reads, openSecret));
  v1.route("/orgs/:org/projects/:project/envs/:env/key-requests", keyRequestRoutes(db, config));
  v1.route("/orgs/:org/shared", sharedRoutes(db));
  v1.route("/orgs/:org/tokens", tokenRoutes(db, auth));
  v1.route("/orgs/:org/audit", auditRoutes(db));
  app.route("/v1", v1);

  app.notFound((c) => errorResponse(c, 404, "not_found", "Not found."));
  app.onError((err, c) => {
    if (err instanceof HttpError) {
      return errorResponse(c, err.status, err.code, err.message, {
        details: err.details,
        retryAfterSeconds: err.retryAfterSeconds,
      });
    }
    if (err instanceof KeyServiceError) {
      log.error("kek_unavailable", { reqId: c.get("requestId"), reason: err.reason });
      return errorResponse(c, 503, "kek_unavailable", "hush can't reach its key service. Try again in a minute.");
    }
    log.error("unhandled", { reqId: c.get("requestId"), err: err.name });
    return errorResponse(c, 500, "internal", "Something went wrong.");
  });

  return app;
}
