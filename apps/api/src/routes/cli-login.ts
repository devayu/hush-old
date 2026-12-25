import {
  approveCliLoginSchema,
  type CliLoginRequest,
  type CliLoginStarted,
  pollCliLoginSchema,
  startCliLoginSchema,
} from "@hush/shared";
import { eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Auth } from "../auth/better-auth";
import { authorizeTokenCreate } from "../auth/policy";
import type { Config } from "../config";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { users } from "../db/schema";
import { errorResponse, HttpError } from "../errors";
import { TokenBucketLimiter } from "../middleware/rateLimit";
import { audit } from "../services/audit";
import { CLI_LOGIN_TTL_SECONDS, type CliLogins } from "../services/cli-logins";
import { mintOrgToken } from "../services/tokens";
import { requireSession } from "./session";
import { parseJson } from "./validate";

const POLL_SECONDS = 2;
const LOGIN_DAYS = 90;

/** What a computer calls before it has a token. Mounted at `/cli-login`. */
export function startCliLoginRoutes(logins: CliLogins, config: Pick<Config, "uiOrigin">) {
  const app = new Hono<AppEnv>();
  const starts = new TokenBucketLimiter(20, 600);
  const polls = new TokenBucketLimiter(600, 60);
  const limit = (c: Context<AppEnv>, limiter: TokenBucketLimiter) => {
    const slot = limiter.consume(c.get("clientIp") || "unknown");
    if (!slot.allowed) {
      throw new HttpError(429, "rate_limited", "Too many requests.", undefined, slot.retryAfterSeconds);
    }
  };
  app.use(
    bodyLimit({
      maxSize: 4096,
      onError: (c) => errorResponse(c, 400, "validation_failed", "Request body is too large."),
    }),
  );

  app.post("/", async (c) => {
    limit(c, starts);
    const input = await parseJson(c, startCliLoginSchema);
    const started = await logins.start({ ...input, ip: c.get("clientIp") || null }).catch(() => {
      throw new HttpError(400, "validation_failed", "Invalid key.");
    });
    if (!started) throw new HttpError(429, "rate_limited", "Too many requests.", undefined, 60);
    const body: CliLoginStarted = {
      ...started,
      url: `${config.uiOrigin}/connect?request=${started.id}`,
      expiresInSeconds: CLI_LOGIN_TTL_SECONDS,
      pollSeconds: POLL_SECONDS,
    };
    return c.json(body, 201);
  });

  app.post("/:id/poll", async (c) => {
    limit(c, polls);
    const { secret } = await parseJson(c, pollCliLoginSchema);
    return c.json(logins.poll(c.req.param("id"), secret));
  });

  return app;
}

/** What the approval page calls. Sessions only: a token must not be able to approve another one. */
export function cliLoginRoutes(db: Db, { confirm, alerts }: Pick<Auth, "confirm" | "alerts">, logins: CliLogins) {
  const app = new Hono<AppEnv>();
  const answered = () => new HttpError(409, "conflict", "This request was already answered.");

  app.get("/cli-logins/:id", (c) => {
    requireSession(c);
    const l = logins.get(c.req.param("id"));
    const body: CliLoginRequest = {
      code: l.code,
      device: l.device,
      ip: l.ip,
      createdAt: new Date(l.createdAt).toISOString(),
      status: l.status === "approving" ? "approved" : l.status,
    };
    c.header("Cache-Control", "private, no-store");
    return c.json(body);
  });

  app.post("/cli-logins/:id/deny", (c) => {
    requireSession(c);
    if (!logins.deny(c.req.param("id"))) throw answered();
    return c.body(null, 204);
  });

  app.post("/orgs/:org/cli-logins/:id/approve", async (c) => {
    const principal = requireSession(c);
    const org = c.get("org");
    const id = c.req.param("id");
    const { scope, ...proof } = await parseJson(c, approveCliLoginSchema);
    authorizeTokenCreate(principal, { orgId: org.id, scope }, org.role);
    // Before the proof, so a page that is too old does not use up a code or passkey.
    if (logins.get(id).status !== "pending") throw answered();
    await confirm.check(principal.userId, proof);

    const email = db.select({ email: users.email }).from(users).where(eq(users.id, principal.userId)).get()?.email;
    const expiresAt = new Date(Date.now() + LOGIN_DAYS * 86_400_000);
    const approved = await logins.approve(id, ({ device, ip }) => {
      const { token, meta } = mintOrgToken(
        db,
        {
          orgId: org.id,
          userId: principal.userId,
          name: device,
          scope,
          projectId: null,
          projectSlug: null,
          environmentId: null,
          envSlug: null,
          expiresAt,
          alerts: true,
          login: true,
        },
        (tx, tok) =>
          audit(tx, c, "token.create", {
            orgId: org.id,
            target: tok.id,
            metadata: {
              tokenId: tok.id,
              name: device,
              scope,
              login: true,
              // The computer's address. The row itself has the browser's.
              requestedFrom: ip,
              expiresAt: expiresAt.toISOString(),
            },
          }),
      );
      alerts.tokenCreated(c, principal.userId, {
        name: device,
        displayPrefix: meta.displayPrefix,
        scope,
        limit: null,
        expiresAt,
      });
      return { token, tokenId: meta.id, orgSlug: org.slug, email: email ?? "" };
    });
    if (!approved) throw answered();
    return c.body(null, 204);
  });

  return app;
}
