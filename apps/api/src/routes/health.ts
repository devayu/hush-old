import type { HealthResponse } from "@quickie/shared";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../context";
import { primaryCanaryOk } from "../crypto/canary";
import type { Keyring } from "../crypto/keyring";
import type { Db } from "../db/client";

/**
 * GET /healthz (public). `kek` is a live decrypt of the primary canary on
 * every call, false whenever the API booted in locked mode. The body never
 * carries key ids, key counts or any other key material.
 */
export function healthRoutes(deps: {
  db: Db;
  keyring: Keyring;
  version: string;
  startedAt: number;
  isLocked: () => boolean;
}) {
  const app = new Hono<AppEnv>();
  app.get("/healthz", (c) => {
    let db = false;
    try {
      deps.db.get(sql`select 1`);
      db = true;
    } catch {
      db = false;
    }
    const kek = db && !deps.isLocked() && primaryCanaryOk(deps.db, deps.keyring);
    const body: HealthResponse = {
      ok: db && kek,
      db,
      kek,
      version: deps.version,
      uptimeSeconds: Math.floor((Date.now() - deps.startedAt) / 1000),
    };
    c.header("Cache-Control", "no-store");
    return c.json(body, body.ok ? 200 : 503);
  });
  return app;
}
