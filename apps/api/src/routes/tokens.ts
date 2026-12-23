import { createTokenSchema, type TokensListResponse } from "@hush/shared";
import { and, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import type { ConfirmPassword } from "../auth/password";
import { authorize, authorizeTokenCreate } from "../auth/policy";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { environments, projects } from "../db/schema";
import { notFound } from "../errors";
import { audit } from "../services/audit";
import { listOrgTokens, mintOrgToken, revokeOrgToken } from "../services/tokens";
import { parseJson } from "./validate";

const MS_PER_DAY = 86_400_000;

/** Mounted at `/v1/orgs/:org/tokens`. */
export function tokenRoutes(db: Db, confirmPassword: ConfirmPassword) {
  const app = new Hono<AppEnv>();

  app.get("/", (c) => {
    const org = c.get("org");
    authorize(c.get("principal"), "token.read", { orgId: org.id }, org.role);
    const body: TokensListResponse = { tokens: listOrgTokens(db, org.id) };
    c.header("Cache-Control", "private, no-store");
    return c.json(body);
  });

  app.post("/", async (c) => {
    const org = c.get("org");
    const principal = c.get("principal");
    authorize(principal, "token.manage", { orgId: org.id }, org.role);
    const input = await parseJson(c, createTokenSchema);

    let projectId: string | null = null;
    let projectSlug: string | null = null;
    let environmentId: string | null = null;
    let envSlug: string | null = null;

    if (input.project) {
      const proj = db
        .select({ id: projects.id, slug: projects.slug })
        .from(projects)
        .where(and(eq(projects.orgId, org.id), eq(projects.slug, input.project), isNull(projects.deletedAt)))
        .get();
      if (!proj) throw notFound();
      projectId = proj.id;
      projectSlug = proj.slug;

      if (input.env) {
        const env = db
          .select({ id: environments.id, slug: environments.slug })
          .from(environments)
          .where(
            and(eq(environments.orgId, org.id), eq(environments.projectId, proj.id), eq(environments.slug, input.env)),
          )
          .get();
        if (!env) throw notFound();
        environmentId = env.id;
        envSlug = env.slug;
      }
    }

    authorizeTokenCreate(principal, { orgId: org.id, scope: input.scope, projectId, environmentId }, org.role);
    // A token outlives the session, so a stolen cookie alone must not be able to mint one.
    if (principal.kind === "session") await confirmPassword(principal.userId, input.password);

    const expiresAt = input.expiresInDays != null ? new Date(Date.now() + input.expiresInDays * MS_PER_DAY) : null;

    const created = mintOrgToken(
      db,
      {
        orgId: org.id,
        userId: principal.userId,
        name: input.name,
        scope: input.scope,
        projectId,
        projectSlug,
        environmentId,
        envSlug,
        expiresAt,
      },
      (tx, tok) => {
        audit(tx, c, "token.create", {
          orgId: org.id,
          projectId,
          environmentId,
          projectSlug,
          environmentSlug: envSlug,
          target: tok.id,
          metadata: {
            tokenId: tok.id,
            name: input.name,
            scope: input.scope,
            ...(expiresAt ? { expiresAt: expiresAt.toISOString() } : {}),
          },
        });
      },
    );

    c.header("Cache-Control", "private, no-store");
    return c.json(created, 201);
  });

  app.delete("/:id", (c) => {
    const org = c.get("org");
    const principal = c.get("principal");
    const tokenId = c.req.param("id");
    authorize(principal, "token.manage", { orgId: org.id, tokenId }, org.role);

    revokeOrgToken(db, { orgId: org.id, tokenId }, (tx, info) => {
      audit(tx, c, "token.revoke", {
        orgId: org.id,
        projectId: info.projectId,
        environmentId: info.environmentId,
        projectSlug: info.projectSlug,
        environmentSlug: info.envSlug,
        target: info.id,
        metadata: {
          tokenId: info.id,
          name: info.name,
          selfRevoke: principal.kind === "token" && principal.tokenId === info.id,
        },
      });
    });

    return c.body(null, 204);
  });

  return app;
}
