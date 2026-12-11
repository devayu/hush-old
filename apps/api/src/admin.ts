import { parseArgs } from "node:util";
import { and, eq, isNull } from "drizzle-orm";
import { createApiToken } from "./auth/api-token";
import { createAuth } from "./auth/better-auth";
import { ensurePersonalOrg } from "./auth/personal-org";
import { loadConfig } from "./config";
import { checkCanaries } from "./crypto/canary";
import { generateKeyLine } from "./crypto/keyring";
import { createDb, type Db } from "./db/client";
import { runMigrations } from "./db/migrate";
import { environments, orgMembers, orgs, projects, session, users } from "./db/schema";
import { createProject } from "./services/projects";
import { upsertSecrets } from "./services/secrets";

const USAGE = `usage: bun run admin <command> [options]

  gen-key --id <id>                                   print a new keyring line
  create-user --email <e> [--name <n>]                password from a hidden prompt (or stdin)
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

/** Hidden TTY prompt; falls back to all of stdin (one trailing newline stripped). */
async function readSecretInput(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) return (await readStdin()).replace(/\r?\n$/, "");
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
  const db = createDb(config.dbPath);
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
      process.stderr.write(`created token ${t.id} (qkt_${t.displayPrefix}…); shown once:\n`);
      process.stdout.write(`${t.token}\n`);
      return;
    }
    default:
      process.stderr.write(USAGE);
      process.exit(cmd ? 2 : 0);
  }
}

await main();
