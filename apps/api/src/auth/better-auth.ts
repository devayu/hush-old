import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { count, eq } from "drizzle-orm";
import type { Config } from "../config";
import type { Db } from "../db/client";
import { account, session, users, verification } from "../db/schema";
import { newId } from "../ids";
import { ensurePersonalOrg } from "./personal-org";

type AuthConfig = Pick<Config, "uiOrigin" | "betterAuthSecret" | "signupMode">;

export function createAuth(db: Db, config: AuthConfig) {
  return betterAuth({
    appName: "quickie",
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
    emailAndPassword: { enabled: true, minPasswordLength: 12 },
    advanced: {
      cookiePrefix: "quickie",
      database: { generateId: () => newId() },
      ipAddress: { ipAddressHeaders: ["x-quickie-client-ip"] },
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
            if ((row?.n ?? 0) > 0) {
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
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
