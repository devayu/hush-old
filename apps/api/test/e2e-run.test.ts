import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProject } from "../src/services/projects";
import { upsertSecrets } from "../src/services/secrets";
import { makeTestApp, seedUser } from "./helpers";

const HUSH = process.env.HUSH_TEST_CLI
  ? ["node", process.env.HUSH_TEST_CLI]
  : ["bun", join(import.meta.dir, "../../cli/src/index.ts")];

describe("e2e: hush run injects secrets", () => {
  const t = makeTestApp();
  let server: ReturnType<typeof Bun.serve>;
  let token = "";
  let configDir = "";
  let readToken = "";

  beforeAll(async () => {
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: t.app.fetch });
    const u = await seedUser(t, "me@x.dev");
    token = u.token;
    const p = createProject(t.db, { orgId: u.orgId, slug: "demo", name: "demo", createdBy: u.userId });
    upsertSecrets(
      t.db,
      t.config.masterKeys,
      { orgId: u.orgId, projectId: p.projectId, environmentId: p.environments.dev as string },
      { HELLO: "world" },
      { type: "system", id: null, name: "admin" },
    );
    const { createApiToken } = await import("../src/auth/api-token");
    readToken = createApiToken(t.db, {
      orgId: u.orgId,
      userId: u.userId,
      name: "prod-only",
      scope: "read",
      projectId: p.projectId,
      environmentId: p.environments.prod as string,
    }).token;
    configDir = mkdtempSync(join(tmpdir(), "hush-e2e-"));
  });

  afterAll(() => {
    server.stop(true);
    rmSync(configDir, { recursive: true, force: true });
  });

  async function cli(args: string[], env: Record<string, string>) {
    const proc = Bun.spawn([...HUSH, ...args], {
      env: { PATH: process.env.PATH ?? "", HOME: configDir, HUSH_CONFIG_DIR: configDir, ...env },
      cwd: configDir,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { stdout, stderr, exitCode };
  }

  function runCli(args: string[], tok = token) {
    return cli(args, { HUSH_API_URL: `http://127.0.0.1:${server.port}`, HUSH_TOKEN: tok, HELLO: "from-shell" });
  }

  test("run -p demo -e dev prints world", async () => {
    const r = await runCli([
      "run",
      "-p",
      "demo",
      "-e",
      "dev",
      "--",
      "bun",
      "-e",
      "process.stdout.write(process.env.HELLO)",
    ]);
    expect(r.stdout).toBe("world");
    expect(r.exitCode).toBe(0);
    // the override is announced by key name only, never the value
    const err = r.stderr;
    expect(err).toContain("overriding HELLO from shell");
    expect(err).not.toContain("world");
  });

  test("HUSH_TOKEN is not passed to the child", async () => {
    const r = await runCli([
      "run",
      "-p",
      "demo",
      "-e",
      "dev",
      "--",
      "bun",
      "-e",
      "process.stdout.write(String(process.env.HUSH_TOKEN))",
    ]);
    expect(r.stdout).toBe("undefined");
  });

  test("child exit code is propagated; unknown command is 127", async () => {
    expect((await runCli(["run", "-p", "demo", "-e", "dev", "--", "bun", "-e", "process.exit(42)"])).exitCode).toBe(42);
    expect((await runCli(["run", "-p", "demo", "-e", "dev", "--", "definitely-not-a-command-xyz"])).exitCode).toBe(127);
  });

  test("bad token -> exit 3; env-restricted token on another env -> 404 exit 1; missing -- -> exit 2", async () => {
    const bad = await runCli(["run", "-p", "demo", "-e", "dev", "--", "true"], `hush_${"A".repeat(43)}`);
    expect(bad.exitCode).toBe(3);
    const restricted = await runCli(["run", "-p", "demo", "-e", "dev", "--", "true"], readToken);
    expect(restricted.exitCode).toBe(1);
    expect((await runCli(["run", "-p", "demo", "-e", "dev"])).exitCode).toBe(2);
  });

  test("export sends ETag and private no-store; If-None-Match -> 304", async () => {
    const url = `http://127.0.0.1:${server.port}/v1/orgs/me/projects/demo/envs/dev/export`;
    const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const etag = res.headers.get("etag") ?? "";
    expect(etag).toMatch(/^W\/"[0-9a-f-]+:1"$/);
    expect(await res.json()).toEqual({ HELLO: "world" });
    const again = await fetch(url, { headers: { authorization: `Bearer ${token}`, "if-none-match": etag } });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
  });

  test("API down: non-prod exit 4, prod exit 5", async () => {
    const down = { HUSH_API_URL: "http://127.0.0.1:1", HUSH_TOKEN: token };
    const prod = await cli(["run", "-p", "demo", "-e", "prod", "--org", "me", "--", "true"], down);
    expect(prod.exitCode).toBe(5);
    expect(prod.stderr).toContain("prod never uses cached secrets");
    const dev = await cli(["run", "-p", "demo", "-e", "dev", "--org", "me", "--", "true"], down);
    expect(dev.exitCode).toBe(4);
  });
});
