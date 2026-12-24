import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TokensListResponse } from "@hush/shared";
import { entryCachePath, tokenCacheDir } from "../src/cache";
import { credentialsPath, writeCredentials } from "../src/config";
import { execCli } from "./helpers";

type RealTestApp = {
  app: { fetch: (req: Request) => Response | Promise<Response> };
  db: unknown;
  config: { masterKeys: unknown };
};

type SeededUser = {
  userId: string;
  orgId: string;
  orgSlug: string;
  cookie: string;
  token: string;
  tokenId: string;
};

type ApiHelpersModule = {
  makeTestApp: () => RealTestApp;
  seedUser: (t: RealTestApp, email: string) => Promise<SeededUser>;
};

type ProjectsServiceModule = {
  createProject: (
    db: unknown,
    opts: { orgId: string; slug: string; name: string; createdBy: string },
  ) => { projectId: string; environments: Record<string, string> };
};

type SecretsServiceModule = {
  upsertSecrets: (
    db: unknown,
    keyring: unknown,
    ref: { orgId: string; projectId: string; environmentId: string },
    values: Record<string, string>,
    actor: { type: "system" | "user" | "token"; id: string | null; name: string },
  ) => unknown;
};

describe("CLI token create|ls|revoke and logout against real in-process API (M4)", () => {
  let server: ReturnType<typeof Bun.serve>;
  let apiUrl = "";
  let owner: SeededUser;
  let rootDir = "";

  beforeAll(async () => {
    const apiHelpersPath = join(import.meta.dir, "../../api/test/helpers.ts");
    const projectsSvcPath = join(import.meta.dir, "../../api/src/services/projects.ts");
    const secretsSvcPath = join(import.meta.dir, "../../api/src/services/secrets.ts");

    const { makeTestApp, seedUser } = (await import(apiHelpersPath)) as ApiHelpersModule;
    const { createProject } = (await import(projectsSvcPath)) as ProjectsServiceModule;
    const { upsertSecrets } = (await import(secretsSvcPath)) as SecretsServiceModule;

    const t = makeTestApp();
    owner = await seedUser(t, "me@x.dev");
    const proj = createProject(t.db, { orgId: owner.orgId, slug: "demo", name: "Demo", createdBy: owner.userId });
    upsertSecrets(
      t.db,
      t.config.masterKeys,
      { orgId: owner.orgId, projectId: proj.projectId, environmentId: proj.environments.dev as string },
      { HELLO: "world-dev" },
      { type: "system", id: null, name: "admin" },
    );
    upsertSecrets(
      t.db,
      t.config.masterKeys,
      { orgId: owner.orgId, projectId: proj.projectId, environmentId: proj.environments.prod as string },
      { HELLO: "world-prod" },
      { type: "system", id: null, name: "admin" },
    );

    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: t.app.fetch });
    apiUrl = `http://127.0.0.1:${server.port}`;
    rootDir = mkdtempSync(join(tmpdir(), "hush-cli-token-test-"));
  });

  afterAll(() => {
    server.stop(true);
    rmSync(rootDir, { recursive: true, force: true });
  });

  function freshSandbox() {
    const dir = mkdtempSync(join(rootDir, "case-"));
    const keychainFile = join(dir, "keychain.json");
    return { dir, keychainFile };
  }

  test("token create --expires-hours makes a token that lasts hours, and only one expiry is accepted", async () => {
    const { dir, keychainFile } = freshSandbox();
    const env = {
      HOME: dir,
      HUSH_CONFIG_DIR: dir,
      HUSH_TEST_KEYCHAIN_FILE: keychainFile,
      HUSH_API_URL: apiUrl,
      HUSH_TOKEN: owner.token,
    };
    const create = (...args: string[]) => execCli(["token", "create", "--name", "short", ...args], { cwd: dir, env });

    const made = await create("--read-only", "--expires-hours", "1");
    expect(made.exitCode).toBe(0);
    const at = Date.parse(made.stderr.match(/expires (\S+)\)/)?.[1] ?? "");
    expect(at - Date.now()).toBeGreaterThan(59 * 60_000);
    expect(at - Date.now()).toBeLessThanOrEqual(60 * 60_000);

    for (const args of [
      ["--expires-hours", "0"],
      ["--expires-hours", "1.5"],
      ["--expires-hours", "1", "--expires-days", "7"],
      ["--expires-hours", "1", "--no-expiry"],
    ]) {
      const bad = await create(...args);
      expect(bad.exitCode).toBe(2);
      expect(bad.stdout).toBe("");
    }
  });

  test("token create prints ONLY the token on stdout (metadata on stderr); created read-only prod token enforces policy", async () => {
    const { dir, keychainFile } = freshSandbox();
    const env = {
      HOME: dir,
      HUSH_CONFIG_DIR: dir,
      HUSH_TEST_KEYCHAIN_FILE: keychainFile,
      HUSH_API_URL: apiUrl,
      HUSH_TOKEN: owner.token,
    };

    const created = await execCli(
      ["token", "create", "--name", "prod-ro", "-p", "demo", "-e", "prod", "--read-only", "--expires-days", "14"],
      { cwd: dir, env },
    );
    expect(created.exitCode).toBe(0);

    // stdout MUST contain ONLY the raw token (+ trailing newline)
    const token = created.stdout.trim();
    expect(token).toMatch(/^hush_[A-Za-z0-9_-]{43}$/);
    expect(created.stdout).toBe(`${token}\n`);

    // Metadata goes to stderr, and stderr never leaks the raw token
    expect(created.stderr).toContain("prod-ro");
    expect(created.stderr).toContain("scope=read");
    expect(created.stderr).toContain("demo/prod");
    expect(created.stderr).not.toContain(token);

    // Using the created read-only prod token: read prod works, write prod -> exit 3, read dev -> exit 1 (404)
    const runProd = await execCli(
      ["run", "-p", "demo", "-e", "prod", "--", "bun", "-e", "process.stdout.write(process.env.HELLO)"],
      { cwd: dir, env: { ...env, HUSH_TOKEN: token } },
    );
    expect(runProd.exitCode).toBe(0);
    expect(runProd.stdout).toBe("world-prod");

    const setProd = await execCli(["set", "FOO", "-p", "demo", "-e", "prod"], {
      cwd: dir,
      env: { ...env, HUSH_TOKEN: token },
      stdin: "x\n",
    });
    expect(setProd.exitCode).toBe(3);

    const runDev = await execCli(["run", "-p", "demo", "-e", "dev", "--", "true"], {
      cwd: dir,
      env: { ...env, HUSH_TOKEN: token },
    });
    expect(runDev.exitCode).toBe(1);

    // token ls --json shows metadata + lastUsedAt populated, never raw token
    const ls = await execCli(["token", "ls", "--json"], { cwd: dir, env });
    expect(ls.exitCode).toBe(0);
    expect(ls.stdout).not.toContain(token);
    const parsed = JSON.parse(ls.stdout) as TokensListResponse;
    const meta = parsed.tokens.find((tok) => tok.name === "prod-ro");
    expect(meta).toMatchObject({
      name: "prod-ro",
      displayPrefix: token.slice(5, 11),
      scope: "read",
      projectSlug: "demo",
      envSlug: "prod",
      revokedAt: null,
    });
    expect(meta?.lastUsedAt).toBeTruthy();
  });

  test("token revoke ID revokes server-side and deletes the cache directory whose token-id is ID", async () => {
    const { dir, keychainFile } = freshSandbox();
    const adminEnv = {
      HOME: dir,
      HUSH_CONFIG_DIR: dir,
      HUSH_TEST_KEYCHAIN_FILE: keychainFile,
      HUSH_API_URL: apiUrl,
      HUSH_TOKEN: owner.token,
    };

    // Create two tokens: target (will be revoked) and bystander (must keep its cache)
    const targetCreate = await execCli(["token", "create", "--name", "revoke-me", "-p", "demo", "-e", "dev"], {
      cwd: dir,
      env: adminEnv,
    });
    expect(targetCreate.exitCode).toBe(0);
    const targetToken = targetCreate.stdout.trim();

    const bystanderCreate = await execCli(["token", "create", "--name", "keep-me", "-p", "demo", "-e", "dev"], {
      cwd: dir,
      env: adminEnv,
    });
    expect(bystanderCreate.exitCode).toBe(0);
    const bystanderToken = bystanderCreate.stdout.trim();

    const ls = await execCli(["token", "ls", "--json"], { cwd: dir, env: adminEnv });
    const tokens = (JSON.parse(ls.stdout) as TokensListResponse).tokens;
    const targetMeta = tokens.find((tok) => tok.name === "revoke-me");
    const bystanderMeta = tokens.find((tok) => tok.name === "keep-me");
    expect(targetMeta).toBeDefined();
    expect(bystanderMeta).toBeDefined();

    // Populate encrypted cache for both tokens in the SAME configDir via credentials so `<tokenFp>/token-id` is written
    for (const [tok, id] of [
      [targetToken, targetMeta?.id ?? ""],
      [bystanderToken, bystanderMeta?.id ?? ""],
    ] as const) {
      writeCredentials(
        { version: 1, hosts: { [apiUrl]: { token: tok, tokenId: id, orgSlug: owner.orgSlug } } },
        { HUSH_CONFIG_DIR: dir },
      );
      const r = await execCli(["run", "-p", "demo", "-e", "dev", "--", "true"], {
        cwd: dir,
        env: { HOME: dir, HUSH_CONFIG_DIR: dir, HUSH_TEST_KEYCHAIN_FILE: keychainFile, HUSH_API_URL: apiUrl },
      });
      expect(r.exitCode).toBe(0);
    }

    const targetDir = tokenCacheDir(dir, targetToken);
    const bystanderDir = tokenCacheDir(dir, bystanderToken);
    expect(existsSync(targetDir)).toBe(true);
    expect(readFileSync(join(targetDir, "token-id"), "utf8").trim()).toBe(targetMeta?.id ?? "");
    expect(existsSync(bystanderDir)).toBe(true);

    // Revoke target token by ID using the owner's unrestricted token
    const rev = await execCli(["token", "revoke", targetMeta?.id ?? ""], { cwd: dir, env: adminEnv });
    expect(rev.exitCode).toBe(0);

    // Local cache directory matching token-id is deleted; bystander's cache survives
    expect(existsSync(targetDir)).toBe(false);
    expect(existsSync(bystanderDir)).toBe(true);

    // Server-side revocation took effect immediately (revoked token -> exit 3)
    const afterRev = await execCli(["whoami"], {
      cwd: dir,
      env: { ...adminEnv, HUSH_TOKEN: targetToken },
    });
    expect(afterRev.exitCode).toBe(3);
  });

  test("logout revokes the current token server-side, deletes its cache dir, and removes the host entry", async () => {
    const { dir, keychainFile } = freshSandbox();

    // Mint a dedicated read-only dev token (proves self-revoke works on logout even for restricted read-only tokens)
    const created = await execCli(
      ["token", "create", "--name", "session-tok", "-p", "demo", "-e", "dev", "--read-only"],
      {
        cwd: dir,
        env: {
          HOME: dir,
          HUSH_CONFIG_DIR: dir,
          HUSH_API_URL: apiUrl,
          HUSH_TOKEN: owner.token,
        },
      },
    );
    expect(created.exitCode).toBe(0);
    const tok = created.stdout.trim();

    // Log in via CLI (stdin) so credentials.json is written cleanly
    const loginRes = await execCli(["login", "--api", apiUrl], {
      cwd: dir,
      env: { HOME: dir, HUSH_CONFIG_DIR: dir, HUSH_TEST_KEYCHAIN_FILE: keychainFile },
      stdin: `${tok}\n`,
    });
    expect(loginRes.exitCode).toBe(0);

    // Run once to populate encrypted cache
    const runRes = await execCli(
      ["run", "-p", "demo", "-e", "dev", "--", "bun", "-e", "process.stdout.write(process.env.HELLO)"],
      {
        cwd: dir,
        env: { HOME: dir, HUSH_CONFIG_DIR: dir, HUSH_TEST_KEYCHAIN_FILE: keychainFile },
      },
    );
    expect(runRes.exitCode).toBe(0);
    expect(runRes.stdout).toBe("world-dev");

    const cacheDir = tokenCacheDir(dir, tok);
    const cacheFile = entryCachePath(dir, { apiUrl, token: tok, org: owner.orgSlug, project: "demo", env: "dev" });
    expect(existsSync(cacheDir)).toBe(true);
    expect(existsSync(cacheFile)).toBe(true);

    // Logout -> self-revokes server-side, deletes cache dir, removes host entry from credentials.json
    const out = await execCli(["logout"], {
      cwd: dir,
      env: { HOME: dir, HUSH_CONFIG_DIR: dir, HUSH_TEST_KEYCHAIN_FILE: keychainFile },
    });
    expect(out.exitCode).toBe(0);

    // Host entry removed
    const creds = JSON.parse(readFileSync(credentialsPath({ HUSH_CONFIG_DIR: dir }), "utf8")) as {
      hosts: Record<string, unknown>;
    };
    expect(creds.hosts[apiUrl]).toBeUndefined();

    // Token cache dir deleted
    expect(existsSync(cacheDir)).toBe(false);

    // Token is revoked server-side (401 -> exit 3)
    const check = await execCli(["whoami"], {
      cwd: dir,
      env: { HOME: dir, HUSH_CONFIG_DIR: dir, HUSH_API_URL: apiUrl, HUSH_TOKEN: tok },
    });
    expect(check.exitCode).toBe(3);

    // Confirmed in server token list with revokedAt set
    const ls = await execCli(["token", "ls", "--json"], {
      cwd: dir,
      env: { HOME: dir, HUSH_CONFIG_DIR: dir, HUSH_API_URL: apiUrl, HUSH_TOKEN: owner.token },
    });
    expect(ls.exitCode).toBe(0);
    const meta = (JSON.parse(ls.stdout) as TokensListResponse).tokens.find((t) => t.name === "session-tok");
    expect(meta?.revokedAt).toBeTruthy();
  });
});
