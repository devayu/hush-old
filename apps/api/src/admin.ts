import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { and, eq, isNull } from "drizzle-orm";
import { createApiToken } from "./auth/api-token";
import { type Auth, createAuth } from "./auth/better-auth";
import { forgetDevices } from "./auth/confirm";
import { removePasskeys } from "./auth/passkeys";
import { ensurePersonalOrg } from "./auth/personal-org";
import { type Config, loadConfig } from "./config";
import { generateKeyLine } from "./crypto/keyring";
import { masterKeys } from "./crypto/master";
import { generateRecoveryKey } from "./crypto/recovery";
import { createVault, recoverKeys, type Vault } from "./crypto/vault";
import { createDb, type Db } from "./db/client";
import { runMigrations } from "./db/migrate";
import { account, apiTokens, environments, orgMembers, orgs, projects, session, twoFactor, users } from "./db/schema";
import { primaryOrgIdForUser, writeAuditRow } from "./services/audit";
import { eraseAccount } from "./services/erase";
import { createProject } from "./services/projects";
import { upsertSecrets } from "./services/secrets";
import { revokeUserTokens } from "./services/tokens";

const USAGE = `usage: bun run admin <command> [options]

  gen-key --id <id>                                   print a new keyring line
  gen-recovery-key --out <new file>                   private recovery key to a file, public key printed
  recover --recovery-key <file>                       lock every environment key with the current master key
  create-user --email <e> [--name <n>]                password from a hidden prompt (or stdin)
  disable-user --email <e>                            disable user, revoke sessions and API tokens
  set-password --email <e>                            set password from prompt/stdin, revoke sessions, passkeys and API tokens
           [--keep-tokens]                          leave API tokens working
  reset-2fa --email <e>                               remove a lost authenticator, revoke sessions
  purge-user --email <e> --yes                        delete the user, their projects, secrets and audit log for good
  create-project --org <slug> --slug <slug> [--name <n>]
  set-secret --org <o> --project <p> --env <e> KEY    value from stdin
  create-token --email <e> --name <n> [--org <o>] [--project <p> --env <e>] [--read-only]
           [--expires-days <d> | --no-expiry]       default 90 days
`;

const ADMIN_ACTOR = { actorType: "system", actorId: null, actorName: "admin" } as const;

function fail(msg: string, code = 1): never {
  process.stderr.write(`admin: ${msg}\n`);
  process.exit(code);
}

async function readStdin(): Promise<string> {
  return await new Response(Bun.stdin.stream()).text();
}

/** Hidden TTY prompt; non-TTY input uses the first line only (passwords never span lines). */
async function readSecretInput(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) {
    const raw = await readStdin();
    const newline = raw.search(/\r?\n/);
    return newline === -1 ? raw : raw.slice(0, newline);
  }
  process.stderr.write(prompt);
  return await new Promise<string>((resolve) => {
    let buf = "";
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off("data", onData);
          process.stderr.write("\n");
          resolve(buf);
          return;
        }
        if (ch === "\u0003") {
          process.stdin.setRawMode(false);
          process.stderr.write("\n");
          process.exit(130);
        }
        if (ch === "\u007f" || ch === "\b") buf = buf.slice(0, -1);
        else buf += ch;
      }
    };
    process.stdin.on("data", onData);
  });
}

async function openDb(): Promise<{ db: Db; config: Config; vault: Vault }> {
  const config = loadConfig();
  const db = createDb(config.dbPath, process.env.NODE_ENV === "production");
  runMigrations(db);
  const vault = createVault(db, masterKeys(config));
  if (await vault.isLocked()) fail("kek_canary_mismatch: the master key does not match this database");
  return { db, config, vault };
}

function findOrg(db: Db, slug: string) {
  return (
    db
      .select()
      .from(orgs)
      .where(and(eq(orgs.slug, slug), isNull(orgs.deletedAt)))
      .get() ?? fail(`org ${slug} not found`)
  );
}

function findProjectEnv(db: Db, orgId: string, projectSlug: string, envSlug: string) {
  const project =
    db
      .select()
      .from(projects)
      .where(and(eq(projects.orgId, orgId), eq(projects.slug, projectSlug), isNull(projects.deletedAt)))
      .get() ?? fail(`project ${projectSlug} not found`);
  const env =
    db
      .select()
      .from(environments)
      .where(and(eq(environments.projectId, project.id), eq(environments.slug, envSlug)))
      .get() ?? fail(`environment ${envSlug} not found`);
  return { project, env };
}

export class AdminError extends Error {
  constructor(
    message: string,
    readonly exitCode = 1,
  ) {
    super(message);
    this.name = "AdminError";
  }
}

/** C3: mark user disabled, delete all sessions, revoke all API tokens, write `user.disable` audit. */
export function disableUser(db: Db, rawEmail: string): { userId: string; email: string } {
  const email = rawEmail.trim().toLowerCase();
  const user = db.select().from(users).where(eq(users.email, email)).get();
  if (!user) throw new AdminError(`user ${email} not found`);
  const now = new Date();
  db.transaction((tx) => {
    tx.update(users).set({ disabledAt: now, updatedAt: now }).where(eq(users.id, user.id)).run();
    tx.delete(session).where(eq(session.userId, user.id)).run();
    tx.update(apiTokens)
      .set({ revokedAt: now })
      .where(and(eq(apiTokens.userId, user.id), isNull(apiTokens.revokedAt)))
      .run();
    writeAuditRow(tx, {
      orgId: primaryOrgIdForUser(tx, user.id),
      actorType: "system",
      actorId: null,
      actorName: "admin",
      action: "user.disable",
      target: user.email,
      createdAt: now,
    });
  });
  return { userId: user.id, email: user.email };
}

/** C3: hash new password with Better Auth's hasher, update credential account, delete sessions and API tokens, write `user.password_set`. */
export async function setUserPassword(
  db: Db,
  auth: Auth,
  rawEmail: string,
  password: string,
  opts: { keepTokens?: boolean } = {},
): Promise<{ userId: string; email: string; tokensRevoked: number }> {
  const email = rawEmail.trim().toLowerCase();
  if (password.length < 12) throw new AdminError("password must be at least 12 characters", 2);
  const user = db.select().from(users).where(eq(users.email, email)).get();
  if (!user) throw new AdminError(`user ${email} not found`);
  const ctx = await auth.$context;
  const hash = await ctx.password.hash(password);
  const now = new Date();
  const tokensRevoked = db.transaction((tx) => {
    const updated = tx
      .update(account)
      .set({ password: hash, updatedAt: now })
      .where(and(eq(account.userId, user.id), eq(account.providerId, "credential")))
      .returning({ id: account.id })
      .all();
    if (updated.length === 0) throw new AdminError(`no credential account for ${email}`);
    tx.delete(session).where(eq(session.userId, user.id)).run();
    // A reset is how a taken-over account is recovered, so credentials minted meanwhile must die too.
    const revoked = opts.keepTokens ? 0 : revokeUserTokens(tx, user.id);
    const passkeysRemoved = removePasskeys(tx, user.id);
    writeAuditRow(tx, {
      orgId: primaryOrgIdForUser(tx, user.id),
      actorType: "system",
      actorId: null,
      actorName: "admin",
      action: "user.password_set",
      target: user.email,
      metadata: { tokensRevoked: revoked, passkeysRemoved },
      createdAt: now,
    });
    return revoked;
  });
  return { userId: user.id, email: user.email, tokensRevoked };
}

/** Lost phone and no backup codes: removes the authenticator, trusted devices and sessions. The password still applies. */
export function resetTwoFactor(db: Db, rawEmail: string): { userId: string; email: string } {
  const email = rawEmail.trim().toLowerCase();
  const user = db.select().from(users).where(eq(users.email, email)).get();
  if (!user) throw new AdminError(`user ${email} not found`);
  if (!user.twoFactorEnabled) throw new AdminError(`${email} has no authenticator`);
  const now = new Date();
  db.transaction((tx) => {
    tx.update(users).set({ twoFactorEnabled: false, updatedAt: now }).where(eq(users.id, user.id)).run();
    tx.delete(twoFactor).where(eq(twoFactor.userId, user.id)).run();
    tx.delete(session).where(eq(session.userId, user.id)).run();
    forgetDevices(tx, user.id);
    writeAuditRow(tx, {
      orgId: primaryOrgIdForUser(tx, user.id),
      actorType: "system",
      actorId: null,
      actorName: "admin",
      action: "user.two_factor_reset",
      target: user.email,
      createdAt: now,
    });
  });
  return { userId: user.id, email: user.email };
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { values: o, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      id: { type: "string" },
      email: { type: "string" },
      name: { type: "string" },
      org: { type: "string" },
      slug: { type: "string" },
      project: { type: "string" },
      env: { type: "string" },
      "read-only": { type: "boolean" },
      "keep-tokens": { type: "boolean" },
      "expires-days": { type: "string" },
      "no-expiry": { type: "boolean" },
      yes: { type: "boolean" },
      out: { type: "string" },
      "recovery-key": { type: "string" },
    },
  });

  switch (cmd) {
    case "gen-key": {
      process.stdout.write(`${generateKeyLine(o.id ?? fail("--id is required", 2))}\n`);
      return;
    }
    case "gen-recovery-key": {
      const out = o.out ?? fail("--out is required", 2);
      const pair = generateRecoveryKey();
      writeFileSync(out, `${pair.privateKey}\n`, { mode: 0o600, flag: "wx" });
      process.stderr.write(`private key saved to ${out}; keep it off every server. Public key:\n`);
      process.stdout.write(`${pair.publicKey}\n`);
      return;
    }
    case "recover": {
      const file = o["recovery-key"] ?? fail("--recovery-key is required", 2);
      const config = loadConfig();
      const db = createDb(config.dbPath, true);
      runMigrations(db);
      const keys = { ...masterKeys(config), recoveryPrivate: readFileSync(file, "utf8").trim() };
      const count = await recoverKeys(db, keys);
      process.stdout.write(`${count} environment keys are now locked with the current master key\n`);
      return;
    }
    case "create-user": {
      const email = (o.email ?? fail("--email is required", 2)).trim().toLowerCase();
      const name = o.name ?? email.split("@")[0] ?? email;
      const { db, config } = await openDb();
      const password = await readSecretInput(`Password for ${email} (min 12 chars): `);
      if (password.length < 12) fail("password must be at least 12 characters", 2);
      // The operator may add users when public signup is closed, and there is no browser here to pass a bot check.
      const auth = createAuth(db, { ...config, signupMode: "open", turnstile: undefined });
      const res = await auth.api.signUpEmail({ body: { email, password, name } }).catch((e: unknown) => {
        fail(`could not create user: ${e instanceof Error ? e.message : "unknown error"}`);
      });
      const userId = res.user.id;
      // signUpEmail signs the user in; the admin script does not need that session.
      db.delete(session).where(eq(session.userId, userId)).run();
      const org = ensurePersonalOrg(db, { id: userId, email });
      writeAuditRow(db, { orgId: org.orgId, ...ADMIN_ACTOR, action: "user.create", target: email });
      process.stdout.write(`created user ${email} (${userId})\npersonal org: ${org.slug}\n`);
      return;
    }
    case "disable-user": {
      const email = o.email ?? fail("--email is required", 2);
      const { db } = await openDb();
      try {
        const res = disableUser(db, email);
        process.stdout.write(`disabled user ${res.email} (${res.userId})\n`);
      } catch (e) {
        if (e instanceof AdminError) fail(e.message, e.exitCode);
        throw e;
      }
      return;
    }
    case "set-password": {
      const email = (o.email ?? fail("--email is required", 2)).trim().toLowerCase();
      const { db, config } = await openDb();
      const password = await readSecretInput(`New password for ${email} (min 12 chars): `);
      const auth = createAuth(db, config);
      try {
        const res = await setUserPassword(db, auth, email, password, { keepTokens: o["keep-tokens"] });
        process.stdout.write(
          `updated password for ${res.email} (${res.userId}); sessions and ${res.tokensRevoked} API tokens revoked\n`,
        );
      } catch (e) {
        if (e instanceof AdminError) fail(e.message, e.exitCode);
        throw e;
      }
      return;
    }
    case "reset-2fa": {
      const { db } = await openDb();
      try {
        const res = resetTwoFactor(db, o.email ?? fail("--email is required", 2));
        process.stdout.write(`removed the authenticator for ${res.email} (${res.userId}); sessions ended\n`);
      } catch (e) {
        if (e instanceof AdminError) fail(e.message, e.exitCode);
        throw e;
      }
      return;
    }
    case "purge-user": {
      const email = (o.email ?? fail("--email is required", 2)).trim().toLowerCase();
      const { db } = await openDb();
      const user = db.select({ id: users.id }).from(users).where(eq(users.email, email)).get();
      if (!user) fail(`user ${email} not found`);
      if (!o.yes) fail(`this deletes ${email} and everything they stored, for good. Add --yes to go ahead`, 2);
      try {
        eraseAccount(db, user.id, "admin");
      } catch (e) {
        fail(e instanceof Error ? e.message : "could not delete the user");
      }
      process.stdout.write(`deleted ${email} (${user.id}) and everything they stored\n`);
      return;
    }
    case "create-project": {
      const { db } = await openDb();
      const org = findOrg(db, o.org ?? fail("--org is required", 2));
      const slug = o.slug ?? fail("--slug is required", 2);
      const owner = db.select().from(orgMembers).where(eq(orgMembers.orgId, org.id)).get();
      createProject(db, { orgId: org.id, slug, name: o.name ?? slug, createdBy: owner?.userId ?? "admin" }, (tx, p) => {
        writeAuditRow(tx, {
          orgId: org.id,
          ...ADMIN_ACTOR,
          action: "project.create",
          projectId: p.project.id,
          projectSlug: p.project.slug,
        });
      });
      process.stdout.write(`created project ${org.slug}/${slug} with dev, staging, prod\n`);
      return;
    }
    case "set-secret": {
      const key = positionals[0] ?? fail("KEY is required", 2);
      const { db, vault } = await openDb();
      const org = findOrg(db, o.org ?? fail("--org is required", 2));
      const { project, env } = findProjectEnv(
        db,
        org.id,
        o.project ?? fail("--project is required", 2),
        o.env ?? fail("--env is required", 2),
      );
      const value = await readSecretInput(`Value for ${key}: `);
      const ref = { orgId: org.id, projectId: project.id, environmentId: env.id };
      const r = await vault.write(ref, (kr) =>
        upsertSecrets(db, kr, ref, { [key]: value }, { type: "system", id: null, name: "admin" }, (tx, out) => {
          writeAuditRow(tx, {
            orgId: org.id,
            ...ADMIN_ACTOR,
            action: out.created.length ? "secret.create" : "secret.update",
            projectId: project.id,
            environmentId: env.id,
            projectSlug: project.slug,
            environmentSlug: env.slug,
            secretKey: key,
          });
        }),
      );
      process.stdout.write(
        `${r.created.length ? "created" : "updated"} ${key} in ${org.slug}/${project.slug}/${env.slug}\n`,
      );
      return;
    }
    case "create-token": {
      const { db } = await openDb();
      const email = (o.email ?? fail("--email is required", 2)).trim().toLowerCase();
      const user = db.select().from(users).where(eq(users.email, email)).get() ?? fail(`user ${email} not found`);
      const membership = o.org
        ? { orgId: findOrg(db, o.org).id }
        : (db.select().from(orgMembers).where(eq(orgMembers.userId, user.id)).get() ?? fail("user has no org"));
      let projectId: string | null = null;
      let environmentId: string | null = null;
      if (o.project) {
        const p =
          db
            .select()
            .from(projects)
            .where(and(eq(projects.orgId, membership.orgId), eq(projects.slug, o.project), isNull(projects.deletedAt)))
            .get() ?? fail(`project ${o.project} not found`);
        projectId = p.id;
        if (o.env) {
          environmentId = findProjectEnv(db, membership.orgId, o.project, o.env).env.id;
        }
      } else if (o.env) {
        fail("--env needs --project", 2);
      }
      const name = o.name ?? fail("--name is required", 2);
      const scope = o["read-only"] ? ("read" as const) : ("write" as const);
      const days = Number(o["expires-days"] ?? 90);
      if (o["no-expiry"] && o["expires-days"]) fail("pass --expires-days or --no-expiry, not both", 2);
      if (!Number.isInteger(days) || days < 1 || days > 3650) fail("--expires-days must be 1 to 3650", 2);
      const expiresAt = o["no-expiry"] ? null : new Date(Date.now() + days * 86_400_000);
      const t = db.transaction((tx) => {
        const created = createApiToken(tx, {
          orgId: membership.orgId,
          userId: user.id,
          name,
          scope,
          projectId,
          environmentId,
          expiresAt,
        });
        writeAuditRow(tx, {
          orgId: membership.orgId,
          ...ADMIN_ACTOR,
          action: "token.create",
          projectId,
          environmentId,
          projectSlug: o.project,
          environmentSlug: o.env,
          target: created.id,
          metadata: { tokenId: created.id, name, scope, ...(expiresAt ? { expiresAt: expiresAt.toISOString() } : {}) },
        });
        return created;
      });
      process.stderr.write(`created token ${t.id} (hush_${t.displayPrefix}…); shown once:\n`);
      process.stdout.write(`${t.token}\n`);
      return;
    }
    default:
      process.stderr.write(USAGE);
      process.exit(cmd ? 2 : 0);
  }
}

if (import.meta.main) {
  await main();
}
