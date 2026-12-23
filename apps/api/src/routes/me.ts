import {
  addPasskeySchema,
  confirmSchema,
  type MeResponse,
  type PasskeyListResponse,
  type Role,
  type TokensRevokedResponse,
} from "@hush/shared";
import { and, eq, isNull } from "drizzle-orm";
import { type Context, Hono } from "hono";
import type { Auth } from "../auth/better-auth";
import { signInMethods } from "../auth/confirm";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { account, apiTokens, environments, orgMembers, orgs, projects, users } from "../db/schema";
import { HttpError } from "../errors";
import { audit, primaryOrgIdForUser } from "../services/audit";
import { eraseAccount } from "../services/erase";
import type { Reads } from "../services/reads";
import { revokeUserTokens } from "../services/tokens";
import { parseJson } from "./validate";

/** GET /v1/me (session or token); DELETE /v1/me/tokens and the POST routes (session only). */
export function meRoutes(
  db: Db,
  { confirm, mailer, passkeys }: Pick<Auth, "confirm" | "mailer" | "passkeys">,
  reads: Reads,
) {
  const app = new Hono<AppEnv>();
  function sessionOnly(c: Context<AppEnv>) {
    const p = c.get("principal");
    if (p.kind !== "session") throw new HttpError(403, "forbidden", "Sign in to the dashboard to do that.");
    return p;
  }
  const emailOf = (userId: string) =>
    db.select({ email: users.email }).from(users).where(eq(users.id, userId)).get()?.email;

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

    const body: MeResponse = {
      user,
      orgs: memberships,
      token,
      security: p.kind === "session" ? signInMethods(db, p.userId) : null,
    };
    c.header("Cache-Control", "private, no-store");
    return c.json(body);
  });

  app.delete("/me/tokens", (c) => {
    const p = sessionOnly(c);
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

  app.post("/me/confirm-code", (c) => {
    const p = sessionOnly(c);
    confirm.sendCode(p.userId);
    return c.body(null, 204);
  });

  app.post("/me/confirm-reveals", async (c) => {
    const p = sessionOnly(c);
    await confirm.check(p.userId, await parseJson(c, confirmSchema));
    reads.confirmed(p);
    return c.body(null, 204);
  });

  app.post("/me/github/disconnect", async (c) => {
    const p = sessionOnly(c);
    const proof = await parseJson(c, confirmSchema);
    if (!signInMethods(db, p.userId).password) {
      throw new HttpError(409, "conflict", "GitHub is your only way to sign in. Set a password first.");
    }
    await confirm.check(p.userId, proof);
    const email = emailOf(p.userId);
    db.transaction((tx) => {
      const gone = tx
        .delete(account)
        .where(and(eq(account.userId, p.userId), eq(account.providerId, "github")))
        .returning({ id: account.id })
        .all();
      if (gone.length === 0) throw new HttpError(409, "conflict", "GitHub is not connected.");
      audit(tx, c, "auth.github_disconnect", {
        orgId: primaryOrgIdForUser(tx, p.userId),
        target: email,
      });
    });
    if (email) mailer?.notice(email, "github_disconnected");
    return c.body(null, 204);
  });

  app.post("/me/delete", async (c) => {
    const p = sessionOnly(c);
    await confirm.check(p.userId, await parseJson(c, confirmSchema));
    const { email } = eraseAccount(db, p.userId, "user");
    mailer?.notice(email, "account_deleted");
    return c.body(null, 204);
  });

  app.get("/me/passkeys", (c) => {
    const body: PasskeyListResponse = { passkeys: passkeys.list(sessionOnly(c).userId) };
    c.header("Cache-Control", "private, no-store");
    return c.json(body);
  });

  /** What the browser needs to answer a confirmation with a passkey. */
  app.post("/me/passkeys/confirm-options", async (c) => c.json(await passkeys.confirmOptions(sessionOnly(c).userId)));

  app.post("/me/passkeys/options", async (c) => {
    const p = sessionOnly(c);
    await confirm.check(p.userId, await parseJson(c, confirmSchema));
    return c.json(await passkeys.addOptions(p.userId));
  });

  app.post("/me/passkeys", async (c) => {
    const p = sessionOnly(c);
    const { response } = await parseJson(c, addPasskeySchema);
    const added = await passkeys.add(p.userId, response, c.req.header("user-agent") ?? null);
    const email = emailOf(p.userId);
    audit(db, c, "auth.passkey_add", {
      orgId: primaryOrgIdForUser(db, p.userId),
      target: email,
      metadata: { name: added.name },
    });
    if (email) mailer?.notice(email, "passkey_added");
    return c.body(null, 204);
  });

  app.post("/me/passkeys/:id/remove", async (c) => {
    const p = sessionOnly(c);
    await confirm.check(p.userId, await parseJson(c, confirmSchema));
    const email = emailOf(p.userId);
    db.transaction((tx) => {
      const { name } = passkeys.remove(tx, p.userId, c.req.param("id"));
      audit(tx, c, "auth.passkey_remove", {
        orgId: primaryOrgIdForUser(tx, p.userId),
        target: email,
        metadata: { name },
      });
    });
    if (email) mailer?.notice(email, "passkey_removed");
    return c.body(null, 204);
  });
  return app;
}
