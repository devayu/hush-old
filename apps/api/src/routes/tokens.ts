import { createTokenSchema, type TokensListResponse, updateTokenSchema } from "@hush/shared";
import { and, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import type { Auth } from "../auth/better-auth";
import { authorize, authorizeTokenCreate } from "../auth/policy";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { apiTokens, environments, projects } from "../db/schema";
import { HttpError, notFound } from "../errors";
import { audit } from "../services/audit";
import { listOrgTokens, mintOrgToken, revokeOrgToken } from "../services/tokens";
import { requireSession } from "./session";
import { parseJson } from "./validate";

const MS_PER_HOUR = 3_600_000;

/** Mounted at `/v1/orgs/:org/tokens`. */
export function tokenRoutes(db: Db, { confirm, alerts }: Pick<Auth, "confirm" | "alerts">) {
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
    if (principal.kind === "session") await confirm.check(principal.userId, input);
    else if (!input.alerts) throw new HttpError(403, "forbidden", "Sign in to the dashboard to turn alerts off.");

    const hours = input.expiresInHours ?? (input.expiresInDays != null ? input.expiresInDays * 24 : null);
    let expiresAt = hours !== null ? new Date(Date.now() + hours * MS_PER_HOUR) : null;
    // A token must not be a way to outlive itself.
    const parent = principal.kind === "token" ? principal : null;
    if (parent?.expiresAt && (!expiresAt || expiresAt > parent.expiresAt)) expiresAt = parent.expiresAt;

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
        alerts: input.alerts,
        parentId: parent?.tokenId,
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
            alerts: input.alerts,
            ...(expiresAt ? { expiresAt: expiresAt.toISOString() } : {}),
          },
        });
      },
    );

    alerts.tokenCreated(c, principal.userId, {
      name: input.name,
      displayPrefix: created.meta.displayPrefix,
      scope: input.scope,
      limit: projectSlug && [projectSlug, envSlug].filter(Boolean).join("/"),
      expiresAt,
    });

    c.header("Cache-Control", "private, no-store");
    return c.json(created, 201);
  });

  /** Session only: a stolen token must not be able to silence itself. */
  app.patch("/:id", async (c) => {
    const org = c.get("org");
    const id = c.req.param("id");
    authorize(c.get("principal"), "token.manage", { orgId: org.id }, org.role);
    const principal = requireSession(c);
    const input = await parseJson(c, updateTokenSchema);
    const token = db
      .select({ userId: apiTokens.userId, name: apiTokens.name, alerts: apiTokens.alerts })
      .from(apiTokens)
      .where(and(eq(apiTokens.id, id), eq(apiTokens.orgId, org.id), isNull(apiTokens.revokedAt)))
      .get();
    if (!token) throw notFound();
    if (token.userId !== principal.userId) {
      throw new HttpError(403, "forbidden", "Only the person who created this token can change its alerts.");
    }
    if (!input.alerts) await confirm.check(principal.userId, input);
    if (token.alerts !== input.alerts) {
      db.transaction((tx) => {
        tx.update(apiTokens).set({ alerts: input.alerts }).where(eq(apiTokens.id, id)).run();
        audit(tx, c, "token.update", {
          orgId: org.id,
          target: id,
          metadata: { tokenId: id, name: token.name, alerts: input.alerts },
        });
      });
    }
    return c.body(null, 204);
  });

  app.delete("/:id", (c) => {
    const org = c.get("org");
    const principal = c.get("principal");
    const tokenId = c.req.param("id");
    authorize(principal, "token.manage", { orgId: org.id, tokenId }, org.role);

    const itself = principal.kind === "token" && principal.tokenId === tokenId;
    // Whoever revokes a token may fear it was stolen, so what it made goes too. Signing out is not that.
    revokeOrgToken(db, { orgId: org.id, tokenId, withChildren: !itself }, (tx, info) => {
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
          selfRevoke: itself,
          ...(info.id === tokenId ? {} : { madeBy: tokenId }),
        },
      });
    });

    return c.body(null, 204);
  });

  return app;
}
