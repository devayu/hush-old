import { type AuditListResponse, auditQuerySchema } from "@quickie/shared";
import { Hono } from "hono";
import { authorize } from "../auth/policy";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { listAuditEvents } from "../services/audit";
import { parseQuery } from "./validate";

/** Mounted at `/v1/orgs/:org/audit`. */
export function auditRoutes(db: Db) {
  const app = new Hono<AppEnv>();

  app.get("/", (c) => {
    const org = c.get("org");
    authorize(c.get("principal"), "audit.read", { orgId: org.id }, org.role);
    const q = parseQuery(c, auditQuerySchema);
    const body: AuditListResponse = listAuditEvents(db, {
      orgId: org.id,
      group: q.group,
      project: q.project,
      cursor: q.cursor,
      limit: q.limit,
    });
    c.header("Cache-Control", "private, no-store");
    return c.json(body);
  });

  return app;
}
