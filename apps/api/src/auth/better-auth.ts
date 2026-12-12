import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { count, eq } from "drizzle-orm";
import type { Config } from "../config";
import type { Db } from "../db/client";
import { account, session, users, verification } from "../db/schema";
import { newId } from "../ids";
import { primaryOrgIdForUser, writeAuditRow } from "../services/audit";
import { ensurePersonalOrg } from "./personal-org";

type AuthConfig = Pick<Config, "uiOrigin" | "betterAuthSecret" | "signupMode">;

function bodyEmail(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const email = (body as { email?: unknown }).email;
  return typeof email === "string" && email.trim() ? email.trim().toLowerCase() : null;
}

export function createAuth(db: Db, config: AuthConfig) {
  // Captures the signing-out userId before /sign-out deletes the session row.
  const signOutUserByRequest = new WeakMap<Request, string>();

  return betterAuth({
    appName: "hush",
    baseURL: config.uiOrigin,
    basePath: "/api/auth",
    trustedOrigins: [config.uiOrigin],
    secret: config.betterAuthSecret,
    telemetry: { enabled: false },
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema: { users, session, account, verification },
    }),
    user: {
      modelName: "users",
      additionalFields: {
        disabledAt: { type: "date", required: false, input: false },
      },
    },
    emailAndPassword: { enabled: true, disableSignUp: config.signupMode === "closed", minPasswordLength: 12 },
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
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async () => {
            if (config.signupMode === "open") return;
            const row = db.select({ n: count() }).from(users).get();
            if (config.signupMode === "closed" || (row?.n ?? 0) > 0) {
              throw new APIError("FORBIDDEN", { code: "signup_closed", message: "signup_closed" });
            }
          },
          after: async (user) => {
            ensurePersonalOrg(db, { id: user.id, email: user.email });
          },
        },
      },
      session: {
        create: {
          before: async (s) => {
            const u = db.select({ disabledAt: users.disabledAt }).from(users).where(eq(users.id, s.userId)).get();
            if (u?.disabledAt) {
              throw new APIError("FORBIDDEN", { code: "user_disabled", message: "This account is disabled." });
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
      after: createAuthMiddleware(async (ctx) => {
        const ip = ctx.headers?.get("x-hush-client-ip") || null;
        const userAgent = ctx.headers?.get("user-agent") || null;
        const requestId = ctx.headers?.get("x-request-id") || null;
        const returned = ctx.context.returned;
        const isApiError = returned instanceof APIError;

        if (ctx.path === "/sign-in/email") {
          if (!isApiError && ctx.context.newSession) {
            const u = ctx.context.newSession.user;
            writeAuditRow(db, {
              orgId: primaryOrgIdForUser(db, u.id),
              actorType: "user",
              actorId: u.id,
              actorName: u.email,
              action: "auth.login",
              target: u.email,
              ip,
              userAgent,
              requestId,
            });
            return;
          }
          if (isApiError) {
            const code = returned.body?.code;
            const email = bodyEmail(ctx.body);
            const u = email
              ? db.select({ id: users.id, email: users.email }).from(users).where(eq(users.email, email)).get()
              : undefined;
            if (code === "user_disabled" || code === "USER_DISABLED") {
              writeAuditRow(db, {
                orgId: u ? primaryOrgIdForUser(db, u.id) : "-",
                actorType: u ? "user" : "anonymous",
                actorId: u?.id ?? null,
                actorName: u?.email ?? email,
                action: "auth.login_disabled",
                target: u?.email ?? email,
                ip,
                userAgent,
                requestId,
              });
              return;
            }
            writeAuditRow(db, {
              orgId: u ? primaryOrgIdForUser(db, u.id) : "-",
              actorType: "anonymous",
              actorId: null,
              actorName: null,
              action: "auth.login_failed",
              target: email,
              ip,
              userAgent,
              requestId,
            });
          }
          return;
        }

        if (ctx.path === "/sign-out" && !isApiError) {
          const userId = ctx.request ? signOutUserByRequest.get(ctx.request) : undefined;
          if (userId) {
            const u = db.select({ id: users.id, email: users.email }).from(users).where(eq(users.id, userId)).get();
            writeAuditRow(db, {
              orgId: primaryOrgIdForUser(db, userId),
              actorType: "user",
              actorId: userId,
              actorName: u?.email ?? null,
              action: "auth.logout",
              target: u?.email ?? null,
              ip,
              userAgent,
              requestId,
            });
          }
          return;
        }

        if (ctx.path === "/change-password" && !isApiError) {
          const u = ctx.context.session?.user ?? ctx.context.newSession?.user;
          if (u) {
            writeAuditRow(db, {
              orgId: primaryOrgIdForUser(db, u.id),
              actorType: "user",
              actorId: u.id,
              actorName: u.email,
              action: "auth.password_change",
              target: u.email,
              ip,
              userAgent,
              requestId,
            });
          }
        }
      }),
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
