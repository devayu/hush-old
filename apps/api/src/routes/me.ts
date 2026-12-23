import type { MeResponse, Role, TokensRevokedResponse } from "@hush/shared";
import { and, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { apiTokens, environments, orgMembers, orgs, projects, users } from "../db/schema";
import { HttpError } from "../errors";
import { audit } from "../services/audit";
import { revokeUserTokens } from "../services/tokens";

/** GET /v1/me (session or token); DELETE /v1/me/tokens (session only). */
export function meRoutes(db: Db) {
  const app = new Hono<AppEnv>();
  app.get("/me", (c) => {
    const p = c.get("principal");
    const user = db
      .select({ id: users.id, email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, p.userId))
      .get();
    if (!user) throw new HttpError(401, "unauthenticated", "Sign in to continue.");

    const memberships = db
      .select({ id: orgs.id, slug: orgs.slug, name: orgs.name, role: orgMembers.role })
      .from(orgMembers)
      .innerJoin(orgs, eq(orgs.id, orgMembers.orgId))
      .where(and(eq(orgMembers.userId, p.userId), isNull(orgs.deletedAt)))
      .orderBy(orgs.createdAt)
      .all()
      .filter((o) => p.kind !== "token" || o.id === p.orgId)
      .map((o) => ({ ...o, role: o.role as Role }));

    let token: MeResponse["token"] = null;
    if (p.kind === "token") {
      const t = db
        .select({
          id: apiTokens.id,
          name: apiTokens.name,
          scope: apiTokens.scope,
          projectSlug: projects.slug,
          envSlug: environments.slug,
        })
        .from(apiTokens)
        .leftJoin(projects, eq(projects.id, apiTokens.projectId))
        .leftJoin(environments, eq(environments.id, apiTokens.environmentId))
        .where(eq(apiTokens.id, p.tokenId))
        .get();
      if (t) token = t;
    }

    const body: MeResponse = { user, orgs: memberships, token };
    c.header("Cache-Control", "private, no-store");
    return c.json(body);
  });

  app.delete("/me/tokens", (c) => {
    const p = c.get("principal");
    if (p.kind !== "session") throw new HttpError(403, "forbidden", "Sign in to the dashboard to do that.");
    const revoked = revokeUserTokens(db, p.userId, (tx, info) => {
      audit(tx, c, "token.revoke", {
        orgId: info.orgId,
        projectId: info.projectId,
        environmentId: info.environmentId,
        projectSlug: info.projectSlug,
        environmentSlug: info.envSlug,
        target: info.id,
        metadata: { tokenId: info.id, name: info.name, selfRevoke: false, all: true },
      });
    });
    const body: TokensRevokedResponse = { revoked };
    return c.json(body);
  });
  return app;
}
