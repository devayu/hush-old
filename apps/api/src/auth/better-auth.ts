import { createHmac, randomBytes } from "node:crypto";
import { passkey as passkeyPlugin } from "@better-auth/passkey";
import type { AuditAction } from "@hush/shared";
import { type BetterAuthPlugin, betterAuth, type GenericEndpointContext } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { emailOTP, twoFactor } from "better-auth/plugins";
import { and, count, eq, lt, ne, notExists } from "drizzle-orm";
import type { Config } from "../config";
import type { Db } from "../db/client";
import { account, orgMembers, passkey, session, twoFactor as twoFactorTable, users, verification } from "../db/schema";
import { HttpError } from "../errors";
import { newId } from "../ids";
import { TokenBucketLimiter } from "../middleware/rateLimit";
import { createAlerts } from "../services/alerts";
import { primaryOrgIdForUser, writeAuditRow } from "../services/audit";
import { CODE_TTL_MINUTES, type Mailer, type NoticeKind } from "../services/mailer";
import { removeOtherAccess } from "../services/recover";
import { checkTurnstile } from "./bot-check";
import { createConfirmIdentity, forgetDevices, KNOWN_DEVICE_PREFIX, signInMethods } from "./confirm";
import { createPasskeys } from "./passkeys";
import { ensurePersonalOrg } from "./personal-org";

type AuthConfig = Pick<Config, "uiOrigin" | "betterAuthSecret" | "signupMode" | "github" | "turnstile">;

const GITHUB_CALLBACK = "/callback/:id";
const PASSKEY_SIGN_IN = "/passkey/verify-authentication";

/**
 * The only Better Auth endpoints the API serves. Everything else answers 404, above all
 * `/sign-in/email-otp` (would skip the password and the authenticator) and
 * `/two-factor/get-totp-uri` (would show the authenticator secret again). Passkeys are added and removed
 * through `/v1/me/passkeys`, which asks for proof of identity.
 */
export const AUTH_ROUTES: ReadonlySet<string> = new Set([
  "GET /get-session",
  "POST /sign-in/email",
  "POST /sign-up/email",
  "POST /sign-in/social",
  "GET /callback/github",
  "POST /sign-out",
  "POST /change-password",
  "POST /email-otp/send-verification-otp",
  "POST /email-otp/verify-email",
  "POST /email-otp/request-password-reset",
  "POST /email-otp/reset-password",
  "POST /two-factor/enable",
  "POST /two-factor/disable",
  "POST /two-factor/verify-totp",
  "POST /two-factor/verify-backup-code",
  "POST /two-factor/generate-backup-codes",
  "POST /link-social",
  "GET /passkey/generate-authenticate-options",
  `POST ${PASSKEY_SIGN_IN}`,
]);

/** Signed-in steps that need proof of identity again. See `createConfirmIdentity`. */
const CONFIRMED_PATHS = new Set([
  "/change-password",
  "/two-factor/enable",
  "/two-factor/disable",
  "/two-factor/generate-backup-codes",
  "/link-social",
]);

/** Paths that send an email to an address the caller typed. */
const EMAILING_PATHS = new Set([
  "/sign-up/email",
  "/email-otp/send-verification-otp",
  "/email-otp/request-password-reset",
]);

/**
 * Paths that may create a session for a user with an authenticator. The two sign-in paths are safe because the
 * two-factor hook below deletes that session and asks for a code. A passkey is itself two factors: the device
 * and its fingerprint, face or PIN. Any other path is refused.
 */
const SESSION_PATHS_WITH_2FA = new Set([
  "/sign-in/email",
  GITHUB_CALLBACK,
  "/two-factor/verify-totp",
  "/two-factor/verify-backup-code",
  "/change-password",
  PASSKEY_SIGN_IN,
]);

/** The longest address that can receive mail. */
const MAX_EMAIL_LENGTH = 254;
const DAY_MS = 86_400_000;
const KNOWN_DEVICE_DAYS = 365;
/** Someone who just signed up knows about their own first sign-ins. */
const NEW_ACCOUNT_MS = 15 * 60_000;

function bodyString(body: unknown, key: string): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const v = (body as Record<string, unknown>)[key];
  return typeof v === "string" ? v : undefined;
}

function bodyEmail(body: unknown): string | null {
  return bodyString(body, "email")?.trim().toLowerCase() || null;
}

function bodyPasskey(body: unknown): Record<string, unknown> | undefined {
  const v = (body as { passkey?: unknown } | undefined)?.passkey;
  return v && typeof v === "object" ? (v as Record<string, unknown>) : undefined;
}

function bodyPasskeyId(body: unknown): string {
  return bodyString((body as { response?: unknown } | undefined)?.response, "id") ?? "";
}

const STATUS_NAMES = {
  400: "BAD_REQUEST",
  403: "FORBIDDEN",
  409: "CONFLICT",
  429: "TOO_MANY_REQUESTS",
} as const;

const tooMany = (retryAfterSeconds: number) =>
  new APIError(
    "TOO_MANY_REQUESTS",
    { code: "rate_limited", message: "Too many requests." },
    { "x-retry-after": String(retryAfterSeconds) },
  );

function toApiError(e: unknown): unknown {
  if (!(e instanceof HttpError)) return e;
  const status = STATUS_NAMES[e.status as keyof typeof STATUS_NAMES] ?? "INTERNAL_SERVER_ERROR";
  const retry = e.retryAfterSeconds === undefined ? undefined : { "x-retry-after": String(e.retryAfterSeconds) };
  return new APIError(status, { code: e.code, message: e.message }, retry);
}

export function createAuth(db: Db, config: AuthConfig, mailer?: Mailer) {
  // Captures the signing-out userId before /sign-out deletes the session row.
  const signOutUserByRequest = new WeakMap<Request, string>();
  // Marks /two-factor/verify-totp requests that turned the authenticator on (as opposed to signing in).
  const enabledTwoFactor = new WeakSet<Request>();
  const alerts = createAlerts(db, mailer);
  // The daily one keeps a single person from using up what the email plan sends for everyone.
  const mailLimiters = [new TokenBucketLimiter(5, 3600), new TokenBucketLimiter(10, 86_400)];

  // Counted per account, because one IP limit does not stop guesses that come from thousands of addresses.
  const guessLimiters = [new TokenBucketLimiter(10, 900), new TokenBucketLimiter(50, 86_400)];

  const passkeys = createPasskeys(db, config.uiOrigin);
  const key = async () => (await auth.$context).secretConfig;
  const confirm = createConfirmIdentity(
    db,
    config.betterAuthSecret,
    {
      encrypt: async (data) => symmetricEncrypt({ key: await key(), data }),
      decrypt: async (data) => symmetricDecrypt({ key: await key(), data }),
      verifyPassword: async (v) => (await auth.$context).password.verify(v),
    },
    passkeys,
    mailer,
  );

  type HookContext = { headers?: Headers | undefined };
  type AuditUser = { id: string; email: string };

  function auditUser(
    ctx: HookContext,
    action: AuditAction,
    user: AuditUser,
    extra: { metadata?: Record<string, unknown>; actorType?: "user" | "anonymous" } = {},
  ) {
    const anonymous = extra.actorType === "anonymous";
    writeAuditRow(db, {
      orgId: primaryOrgIdForUser(db, user.id),
      actorType: anonymous ? "anonymous" : "user",
      actorId: anonymous ? null : user.id,
      actorName: anonymous ? null : user.email,
      action,
      target: user.email,
      ip: ctx.headers?.get("x-hush-client-ip") || null,
      userAgent: ctx.headers?.get("user-agent") || null,
      requestId: ctx.headers?.get("x-request-id") || null,
      metadata: extra.metadata,
    });
  }

  const findUser = (where: { id: string } | { email: string }) =>
    db
      .select({ id: users.id, email: users.email, emailVerified: users.emailVerified })
      .from(users)
      .where("id" in where ? eq(users.id, where.id) : eq(users.email, where.email))
      .get();

  /**
   * Marks this browser as one the user signs in from. False when it was not known before.
   * One random id per browser, one row per user on it.
   */
  async function rememberDevice(ctx: GenericEndpointContext, userId: string): Promise<boolean> {
    const cookie = ctx.context.createAuthCookie("device", { maxAge: KNOWN_DEVICE_DAYS * 86_400 });
    const id = (await ctx.getSignedCookie(cookie.name, ctx.context.secret)) || randomBytes(24).toString("base64url");
    const identifier = `${KNOWN_DEVICE_PREFIX}${id}-${userId}`;
    const now = new Date();
    const known = db.delete(verification).where(eq(verification.identifier, identifier)).returning().all();
    db.insert(verification)
      .values({
        id: newId(),
        identifier,
        value: userId,
        expiresAt: new Date(now.getTime() + KNOWN_DEVICE_DAYS * DAY_MS),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    await ctx.setSignedCookie(cookie.name, id, ctx.context.secret, cookie.attributes);
    return known.some((row) => row.expiresAt > now);
  }

  /** A browser this account has signed in from before. Strangers guessing cannot lock its owner out there. */
  async function onKnownDevice(ctx: GenericEndpointContext, email: string): Promise<boolean> {
    const cookie = ctx.context.createAuthCookie("device");
    const id = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
    const user = id ? findUser({ email }) : undefined;
    if (!user) return false;
    const row = db
      .select({ expiresAt: verification.expiresAt })
      .from(verification)
      .where(eq(verification.identifier, `${KNOWN_DEVICE_PREFIX}${id}-${user.id}`))
      .get();
    return row !== undefined && row.expiresAt.getTime() > Date.now();
  }

  /** After the last step of a sign-in, so the session is real. */
  async function signedIn(
    ctx: GenericEndpointContext,
    user: AuditUser & { createdAt: Date },
    metadata: Record<string, unknown>,
  ) {
    const known = await rememberDevice(ctx, user.id);
    auditUser(ctx, "auth.login", user, { metadata: known ? metadata : { ...metadata, newDevice: true } });
    if (known || Date.now() - user.createdAt.getTime() < NEW_ACCOUNT_MS) return;
    alerts.newDevice(user.id, {
      ip: ctx.headers?.get("x-hush-client-ip") ?? null,
      userAgent: ctx.headers?.get("user-agent") ?? null,
    });
  }

  /** Sign-ups that never entered their code hold no data. Removing them frees the address again. */
  function dropAbandonedSignUps() {
    db.delete(users)
      .where(
        and(
          eq(users.emailVerified, false),
          lt(users.createdAt, new Date(Date.now() - DAY_MS)),
          notExists(db.select({ id: orgMembers.orgId }).from(orgMembers).where(eq(orgMembers.userId, users.id))),
        ),
      )
      .run();
  }

  const twoFactorPlugin = twoFactor({ issuer: "hush", allowPasswordless: true });
  // The plugin only challenges password sign-in. GitHub sign-in must not be a way around the authenticator.
  for (const hook of twoFactorPlugin.hooks.after) {
    const matches = hook.matcher;
    hook.matcher = (ctx) => ctx.path === GITHUB_CALLBACK || matches(ctx);
  }

  /** Listed last, so it sees the outcome after the two-factor plugin has replaced the session with a challenge. */
  const auditPlugin = {
    id: "hush-audit",
    hooks: {
      after: [
        {
          matcher: () => true,
          handler: createAuthMiddleware(async (ctx) => {
            const { returned, newSession } = ctx.context;
            const notify = (kind: NoticeKind, email: string) => mailer?.notice(email, kind);

            if (ctx.path === GITHUB_CALLBACK) {
              if (newSession) {
                await signedIn(ctx, newSession.user, { method: "github" });
              } else if (returned && typeof returned === "object" && "twoFactorRedirect" in returned) {
                const to = ctx.context.responseHeaders?.get("location") ?? "/";
                const target = new URL(to, config.uiOrigin);
                const next = encodeURIComponent(target.pathname + target.search);
                throw ctx.redirect(`${config.uiOrigin}/login/code?next=${next}`);
              }
              return;
            }

            const failed = returned instanceof APIError;
            const user = ctx.context.session?.user ?? newSession?.user;

            switch (ctx.path) {
              case "/sign-in/email": {
                if (!failed) {
                  if (newSession) await signedIn(ctx, newSession.user, { method: "password" });
                  return;
                }
                const code = returned.body?.code;
                const email = bodyEmail(ctx.body);
                const known = email ? findUser({ email }) : undefined;
                // Nobody could read a row about an address without an account, and rows are never deleted.
                if (!known) return;
                const disabled = code === "user_disabled" || code === "USER_DISABLED";
                writeAuditRow(db, {
                  orgId: primaryOrgIdForUser(db, known.id),
                  actorType: disabled ? "user" : "anonymous",
                  actorId: disabled ? known.id : null,
                  actorName: disabled ? known.email : null,
                  action: disabled ? "auth.login_disabled" : "auth.login_failed",
                  target: known.email,
                  ip: ctx.headers?.get("x-hush-client-ip") || null,
                  userAgent: ctx.headers?.get("user-agent") || null,
                  requestId: ctx.headers?.get("x-request-id") || null,
                });
                return;
              }

              case PASSKEY_SIGN_IN: {
                const used = bodyPasskeyId(ctx.body);
                if (newSession) {
                  db.update(passkey).set({ lastUsedAt: new Date() }).where(eq(passkey.credentialID, used)).run();
                  await signedIn(ctx, newSession.user, { method: "passkey" });
                  return;
                }
                const owner = db
                  .select({ id: users.id, email: users.email })
                  .from(passkey)
                  .innerJoin(users, eq(users.id, passkey.userId))
                  .where(eq(passkey.credentialID, used))
                  .get();
                if (!failed || !owner) return;
                const disabled = returned.body?.code === "user_disabled";
                auditUser(ctx, disabled ? "auth.login_disabled" : "auth.login_failed", owner, {
                  actorType: disabled ? "user" : "anonymous",
                  metadata: { method: "passkey" },
                });
                return;
              }

              case "/two-factor/verify-totp":
              case "/two-factor/verify-backup-code": {
                if (failed) {
                  // No session yet, so the user comes from the signed challenge cookie.
                  const cookie = ctx.context.createAuthCookie("two_factor");
                  const id = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
                  const challenge = id ? await ctx.context.internalAdapter.findVerificationValue(id) : null;
                  const target = challenge ? findUser({ id: challenge.value }) : undefined;
                  if (target) auditUser(ctx, "auth.two_factor_failed", target, { actorType: "anonymous" });
                  return;
                }
                if (!newSession) return;
                if (ctx.request && enabledTwoFactor.has(ctx.request)) {
                  // Sessions opened before the authenticator was set up never proved the second factor.
                  db.delete(session)
                    .where(and(eq(session.userId, newSession.user.id), ne(session.token, newSession.session.token)))
                    .run();
                  auditUser(ctx, "auth.two_factor_on", newSession.user);
                  notify("two_factor_on", newSession.user.email);
                  return;
                }
                const method = ctx.path === "/two-factor/verify-totp" ? "authenticator" : "backup_code";
                await signedIn(ctx, newSession.user, { secondFactor: method });
                return;
              }

              case "/sign-out": {
                const id = !failed && ctx.request ? signOutUserByRequest.get(ctx.request) : undefined;
                const target = id ? findUser({ id }) : undefined;
                if (target) auditUser(ctx, "auth.logout", target);
                return;
              }
            }

            if (failed || !user) return;
            switch (ctx.path) {
              case "/change-password":
                forgetDevices(db, user.id);
                await rememberDevice(ctx, user.id);
                auditUser(ctx, "auth.password_change", user);
                notify("password_changed", user.email);
                return;
              case "/two-factor/disable":
                forgetDevices(db, user.id);
                await rememberDevice(ctx, user.id);
                auditUser(ctx, "auth.two_factor_off", user);
                notify("two_factor_off", user.email);
                return;
              case "/two-factor/generate-backup-codes":
                auditUser(ctx, "auth.backup_codes_new", user);
                return;
            }
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;

  const auth = betterAuth({
    appName: "hush",
    baseURL: config.uiOrigin,
    basePath: "/api/auth",
    trustedOrigins: [config.uiOrigin],
    secret: config.betterAuthSecret,
    telemetry: { enabled: false },
    onAPIError: { errorURL: `${config.uiOrigin}/login` },
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema: { users, session, account, verification, twoFactor: twoFactorTable, passkey },
    }),
    user: {
      modelName: "users",
      additionalFields: {
        disabledAt: { type: "date", required: false, input: false },
      },
    },
    account: {
      // Sign-in only needs the GitHub account id. See the `account` database hooks: tokens are never stored.
      updateAccountOnSignIn: false,
      accountLinking: { enabled: true, disableImplicitLinking: true, allowDifferentEmails: true },
    },
    socialProviders: config.github
      ? { github: { clientId: config.github.clientId, clientSecret: config.github.clientSecret } }
      : {},
    emailAndPassword: {
      enabled: true,
      disableSignUp: config.signupMode === "closed",
      minPasswordLength: 12,
      requireEmailVerification: mailer !== undefined,
      revokeSessionsOnPasswordReset: true,
      onExistingUserSignUp: async ({ user }) => {
        if (user.emailVerified) mailer?.notice(user.email, "account_exists");
      },
      onPasswordReset: async ({ user }, request) => {
        const removed = removeOtherAccess(db, user.id);
        forgetDevices(db, user.id);
        auditUser({ headers: request?.headers }, "auth.password_reset", user, { metadata: removed });
        mailer?.notice(user.email, "password_reset");
      },
    },
    emailVerification: {
      autoSignInAfterVerification: false,
      afterEmailVerification: async (user, request) => {
        ensurePersonalOrg(db, { id: user.id, email: user.email });
        auditUser({ headers: request?.headers }, "user.create", user, { metadata: { method: "password" } });
      },
    },
    plugins: [
      twoFactorPlugin,
      passkeyPlugin({
        rpID: new URL(config.uiOrigin).hostname,
        rpName: "hush",
        origin: config.uiOrigin,
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      }),
      ...(mailer
        ? [
            emailOTP({
              expiresIn: CODE_TTL_MINUTES * 60,
              allowedAttempts: 5,
              sendVerificationOnSignUp: true,
              rateLimit: { window: 60, max: 5 },
              storeOTP: {
                hash: async (otp) =>
                  createHmac("sha256", config.betterAuthSecret).update(`hush/email-otp/${otp}`).digest("hex"),
              },
              sendVerificationOTP: async ({ email, otp, type }) => {
                const user = findUser({ email });
                if (type === "forget-password" && user) mailer.code(user.email, "reset", otp);
                // Sign-up answers the same for a taken address; its owner gets `account_exists` instead of a code.
                if (type === "email-verification" && user && !user.emailVerified) {
                  mailer.code(user.email, "verify", otp);
                }
              },
            }),
          ]
        : []),
      auditPlugin,
    ],
    advanced: {
      cookiePrefix: "hush",
      database: { generateId: () => newId() },
      ipAddress: { ipAddressHeaders: ["x-hush-client-ip"] },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 14,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    },
    rateLimit: {
      enabled: true,
      storage: "memory",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-up/email": { window: 3600, max: 3 },
        "/sign-in/social": { window: 60, max: 10 },
        "/passkey/generate-authenticate-options": { window: 60, max: 20 },
        [PASSKEY_SIGN_IN]: { window: 60, max: 10 },
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user, ctx) => {
            if (config.signupMode !== "open") {
              const row = db.select({ n: count() }).from(users).get();
              if (config.signupMode === "closed" || (row?.n ?? 0) > 0) {
                throw new APIError("FORBIDDEN", { code: "signup_closed", message: "signup_closed" });
              }
            }
            if (ctx?.path === GITHUB_CALLBACK && !user.emailVerified) {
              throw new APIError("FORBIDDEN", {
                code: "github_email_unverified",
                message: "Verify your email on GitHub first.",
              });
            }
            // Without email there is nothing to verify against: the operator vouches for the account.
            if (!mailer) return { data: { ...user, emailVerified: true } };
          },
          after: async (user, ctx) => {
            // An unverified sign-up gets no org, so it cannot hold an org name it never earned.
            if (!user.emailVerified) return;
            ensurePersonalOrg(db, { id: user.id, email: user.email });
            if (ctx?.path === GITHUB_CALLBACK) {
              auditUser(ctx, "user.create", user, { metadata: { method: "github" } });
            }
          },
        },
        update: {
          after: async (user, ctx) => {
            if (ctx?.path === "/two-factor/verify-totp" && ctx.request && user.twoFactorEnabled) {
              enabledTwoFactor.add(ctx.request);
            }
          },
        },
      },
      account: {
        create: {
          before: async (row) => ({ data: { ...row, accessToken: null, refreshToken: null, idToken: null } }),
          after: async (row, ctx) => {
            if (row.providerId !== "github" || !ctx) return;
            const user = findUser({ id: row.userId });
            if (!user) return;
            auditUser(ctx, "auth.github_connect", user);
            // A brand new GitHub sign-up has no other way in yet, so there is nothing to warn about.
            if (signInMethods(db, user.id).password) mailer?.notice(user.email, "github_connected");
          },
        },
        update: {
          before: async (row) => ({ data: { ...row, accessToken: null, refreshToken: null, idToken: null } }),
        },
      },
      session: {
        create: {
          before: async (s, ctx) => {
            const u = db
              .select({ disabledAt: users.disabledAt, twoFactorEnabled: users.twoFactorEnabled })
              .from(users)
              .where(eq(users.id, s.userId))
              .get();
            if (u?.disabledAt) {
              throw new APIError("FORBIDDEN", { code: "user_disabled", message: "This account is disabled." });
            }
            if (u?.twoFactorEnabled && !SESSION_PATHS_WITH_2FA.has(ctx?.path ?? "")) {
              throw new APIError("FORBIDDEN", {
                code: "two_factor_required",
                message: "Sign in with your authenticator.",
              });
            }
          },
        },
        delete: {
          before: async (s, ctx) => {
            if (ctx?.path === "/sign-out" && ctx.request) {
              signOutUserByRequest.set(ctx.request, s.userId);
            }
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // The limits below remember each address, so a made-up long one would cost memory for a day.
        if ((bodyString(ctx.body, "email")?.length ?? 0) > MAX_EMAIL_LENGTH) {
          throw new APIError("BAD_REQUEST", { code: "INVALID_EMAIL", message: "Invalid email" });
        }

        if (EMAILING_PATHS.has(ctx.path) && mailer) {
          const email = bodyEmail(ctx.body);
          // Per address and before any lookup, so it neither floods an inbox nor reveals who has an account.
          // A known browser counts apart: strangers who use up the limit must not keep the owner from a reset.
          const key = email && (await onKnownDevice(ctx, email)) ? `known ${email}` : email;
          const slot = key ? mailLimiters.map((l) => l.consume(key)).find((s) => !s.allowed) : undefined;
          if (slot) throw tooMany(slot.retryAfterSeconds);
        }

        if (ctx.path === "/sign-in/email") {
          const email = bodyEmail(ctx.body);
          // Same answer whether or not the address has an account.
          if (email && !(await onKnownDevice(ctx, email))) {
            const slot = guessLimiters.map((l) => l.consume(email)).find((s) => !s.allowed);
            if (slot) throw tooMany(slot.retryAfterSeconds);
          }
          return;
        }

        if (ctx.path === "/sign-up/email") {
          if (config.turnstile && config.signupMode !== "closed") {
            const result = await checkTurnstile(config.turnstile.secret, bodyString(ctx.body, "botCheck"));
            if (result !== "human") {
              const code = result === "refused" ? "bot_check_failed" : "bot_check_unavailable";
              throw new APIError("BAD_REQUEST", { code, message: "The bot check did not pass." });
            }
          }
          dropAbandonedSignUps();
          return;
        }

        if (ctx.path === "/email-otp/send-verification-otp" && bodyString(ctx.body, "type") !== "email-verification") {
          throw new APIError("BAD_REQUEST", { code: "validation_failed", message: "Unsupported code type." });
        }

        if (ctx.path === "/email-otp/verify-email") {
          // The code proves the inbox, the password proves who signed up. Without the second check, someone could
          // sign up with a stranger's address and have the stranger's own code activate a password they chose.
          const user = findUser({ email: bodyEmail(ctx.body) ?? "" });
          const password = bodyString(ctx.body, "password") ?? "";
          // Only sign-ups are checked here. Otherwise this would be a way to guess passwords without a limit.
          const hash =
            user && !user.emailVerified
              ? db
                  .select({ hash: account.password })
                  .from(account)
                  .where(and(eq(account.userId, user.id), eq(account.providerId, "credential")))
                  .get()?.hash
              : undefined;
          if (!hash || !(await ctx.context.password.verify({ hash, password }))) {
            throw new APIError("BAD_REQUEST", { code: "INVALID_OTP", message: "Invalid code" });
          }
          return;
        }

        // Better Auth counts wrong codes only while signing in. With a session, these would be a way to try codes
        // without a limit and then use the right one to confirm something. See `confirm` for the counted way.
        if (ctx.path === "/two-factor/verify-totp" || ctx.path === "/two-factor/verify-backup-code") {
          const current = await getSessionFromCtx(ctx);
          if (current && signInMethods(db, current.user.id).twoFactor) {
            throw new APIError("CONFLICT", { code: "conflict", message: "The authenticator is already on." });
          }
          return;
        }

        if (CONFIRMED_PATHS.has(ctx.path)) {
          const current = await getSessionFromCtx(ctx);
          if (!current) return;
          const password = bodyString(ctx.body, "password") ?? bodyString(ctx.body, "currentPassword");
          try {
            await confirm.check(current.user.id, {
              password,
              code: bodyString(ctx.body, "code"),
              passkey: bodyPasskey(ctx.body),
            });
          } catch (e) {
            throw toApiError(e);
          }
        }
      }),
    },
  });

  return Object.assign(auth, { confirm, passkeys, mailer, alerts });
}

export type Auth = ReturnType<typeof createAuth>;
