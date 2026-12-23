import type { HealthResponse } from "@hush/shared";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../context";
import type { Vault } from "../crypto/vault";
import type { Db } from "../db/client";

/**
 * GET /healthz (public). `kek` is a live decrypt of the primary canary, false
 * whenever the API booted in locked mode. A key service is asked at most once a minute. The body never
 * carries key ids, key counts or any other key material.
 */
export function healthRoutes(deps: { db: Db; vault: Vault; version: string; startedAt: number }) {
  const app = new Hono<AppEnv>();
  app.get("/healthz", async (c) => {
    let db = false;
    try {
      deps.db.get(sql`select 1`);
      db = true;
    } catch {
      db = false;
    }
    const kek = db && (await deps.vault.check());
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
