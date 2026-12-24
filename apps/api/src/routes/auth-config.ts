import type { AuthConfigResponse } from "@hush/shared";
import { count } from "drizzle-orm";
import { Hono } from "hono";
import type { Config } from "../config";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { users } from "../db/schema";

/** GET /auth-config (public): which sign-in options the login page shows. */
export function authConfigRoutes(
  db: Db,
  config: Pick<Config, "signupMode" | "email" | "github" | "turnstile" | "vercel">,
) {
  const app = new Hono<AppEnv>();
  app.get("/auth-config", (c) => {
    const signup =
      config.signupMode === "open" ||
      (config.signupMode === "first-user" && (db.select({ n: count() }).from(users).get()?.n ?? 0) === 0);
    const body: AuthConfigResponse = {
      signup,
      github: config.github !== undefined,
      email: config.email !== undefined,
      botCheck: config.turnstile?.siteKey ?? null,
      vercel: config.vercel !== undefined,
    };
    c.header("Cache-Control", "no-store");
    return c.json(body);
  });
  return app;
}
