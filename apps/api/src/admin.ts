import { parseArgs } from "node:util";
import { and, eq, isNull } from "drizzle-orm";
import { createApiToken } from "./auth/api-token";
import { type Auth, createAuth } from "./auth/better-auth";
import { ensurePersonalOrg } from "./auth/personal-org";
import { loadConfig } from "./config";
import { checkCanaries } from "./crypto/canary";
import { generateKeyLine } from "./crypto/keyring";
import { createDb, type Db } from "./db/client";
import { runMigrations } from "./db/migrate";
import { account, apiTokens, environments, orgMembers, orgs, projects, session, users } from "./db/schema";
import { primaryOrgIdForUser, writeAuditRow } from "./services/audit";
import { createProject } from "./services/projects";
import { upsertSecrets } from "./services/secrets";

const USAGE = `usage: bun run admin <command> [options]

  gen-key --id <id>                                   print a new keyring line
  create-user --email <e> [--name <n>]                password from a hidden prompt (or stdin)
  disable-user --email <e>                            disable user, revoke sessions and API tokens
  set-password --email <e>                            set password from prompt/stdin, revoke sessions
  create-project --org <slug> --slug <slug> [--name <n>]
  set-secret --org <o> --project <p> --env <e> KEY    value from stdin
  create-token --email <e> --name <n> [--org <o>] [--project <p> --env <e>] [--read-only]
`;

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

function openDb(): { db: Db; config: ReturnType<typeof loadConfig> } {
  const config = loadConfig();
  const db = createDb(config.dbPath, process.env.NODE_ENV === "production");
  runMigrations(db);
  try {
    checkCanaries(db, config.masterKeys);
  } catch {
    fail("kek_canary_mismatch: the master key does not match this database");
  }
  return { db, config };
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

/** C3: hash new password with Better Auth's hasher, update credential account, delete sessions, write `user.password_set`. */
export async function setUserPassword(
  db: Db,
  auth: Auth,
  rawEmail: string,
  password: string,
): Promise<{ userId: string; email: string }> {
  const email = rawEmail.trim().toLowerCase();
  if (password.length < 12) throw new AdminError("password must be at least 12 characters", 2);
  const user = db.select().from(users).where(eq(users.email, email)).get();
  if (!user) throw new AdminError(`user ${email} not found`);
  const ctx = await auth.$context;
  const hash = await ctx.password.hash(password);
  const now = new Date();
  db.transaction((tx) => {
    const updated = tx
      .update(account)
      .set({ password: hash, updatedAt: now })
      .where(and(eq(account.userId, user.id), eq(account.providerId, "credential")))
      .returning({ id: account.id })
      .all();
    if (updated.length === 0) throw new AdminError(`no credential account for ${email}`);
    tx.delete(session).where(eq(session.userId, user.id)).run();
    writeAuditRow(tx, {
      orgId: primaryOrgIdForUser(tx, user.id),
      actorType: "system",
      actorId: null,
      actorName: "admin",
      action: "user.password_set",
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
    },
  });

  switch (cmd) {
    case "gen-key": {
      process.stdout.write(`${generateKeyLine(o.id ?? fail("--id is required", 2))}\n`);
      return;
    }
    case "create-user": {
      const email = (o.email ?? fail("--email is required", 2)).trim().toLowerCase();
      const name = o.name ?? email.split("@")[0] ?? email;
      const { db, config } = openDb();
      const password = await readSecretInput(`Password for ${email} (min 12 chars): `);
      if (password.length < 12) fail("password must be at least 12 characters", 2);
      // The operator on the VPS may add users even when public signup is closed.
      const auth = createAuth(db, { ...config, signupMode: "open" });
      const res = await auth.api.signUpEmail({ body: { email, password, name } }).catch((e: unknown) => {
        fail(`could not create user: ${e instanceof Error ? e.message : "unknown error"}`);
      });
      const userId = res.user.id;
      // signUpEmail signs the user in; the admin script does not need that session.
      db.delete(session).where(eq(session.userId, userId)).run();
      const org = ensurePersonalOrg(db, { id: userId, email });
      process.stdout.write(`created user ${email} (${userId})\npersonal org: ${org.slug}\n`);
      return;
    }
    case "disable-user": {
      const email = o.email ?? fail("--email is required", 2);
      const { db } = openDb();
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
      const { db, config } = openDb();
      const password = await readSecretInput(`New password for ${email} (min 12 chars): `);
      const auth = createAuth(db, config);
      try {
        const res = await setUserPassword(db, auth, email, password);
        process.stdout.write(`updated password for ${res.email} (${res.userId}); existing sessions revoked\n`);
      } catch (e) {
        if (e instanceof AdminError) fail(e.message, e.exitCode);
        throw e;
      }
      return;
    }
    case "create-project": {
      const { db } = openDb();
      const org = findOrg(db, o.org ?? fail("--org is required", 2));
      const slug = o.slug ?? fail("--slug is required", 2);
      const owner = db.select().from(orgMembers).where(eq(orgMembers.orgId, org.id)).get();
      createProject(db, { orgId: org.id, slug, name: o.name ?? slug, createdBy: owner?.userId ?? "admin" });
      process.stdout.write(`created project ${org.slug}/${slug} with dev, staging, prod\n`);
      return;
    }
    case "set-secret": {
      const key = positionals[0] ?? fail("KEY is required", 2);
      const { db, config } = openDb();
      const org = findOrg(db, o.org ?? fail("--org is required", 2));
      const { project, env } = findProjectEnv(
        db,
        org.id,
        o.project ?? fail("--project is required", 2),
        o.env ?? fail("--env is required", 2),
      );
      const value = await readSecretInput(`Value for ${key}: `);
      const r = upsertSecrets(
        db,
        config.masterKeys,
        { orgId: org.id, projectId: project.id, environmentId: env.id },
        { [key]: value },
        { type: "system", id: null, name: "admin" },
      );
      process.stdout.write(
        `${r.created.length ? "created" : "updated"} ${key} in ${org.slug}/${project.slug}/${env.slug}\n`,
      );
      return;
    }
    case "create-token": {
      const { db } = openDb();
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
      const t = createApiToken(db, {
        orgId: membership.orgId,
        userId: user.id,
        name: o.name ?? fail("--name is required", 2),
        scope: o["read-only"] ? "read" : "write",
        projectId,
        environmentId,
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
