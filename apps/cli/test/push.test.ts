import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execCli, type MockApiServer, startMockApi } from "./helpers";

type Item = Record<string, unknown> & { key: string };
type Call = { method: string; path: string; query: Record<string, string>; auth: string | null; body: Item[] | null };

describe("CLI push vercel", () => {
  let api: MockApiServer;
  let vercel: ReturnType<typeof Bun.serve>;
  let calls: Call[];
  let envs: Item[];
  let listExtra: Record<string, unknown>;
  let reply: ((body: Item[], n: number) => Response) | null;
  let dir: string;

  beforeEach(() => {
    api = startMockApi();
    api.setSecret("demo", "prod", "DB_URL", "postgres://secret-value-1");
    api.setSecret("demo", "prod", "API_KEY", "secret-value-2");
    calls = [];
    envs = [];
    listExtra = {};
    reply = null;
    dir = mkdtempSync(join(tmpdir(), "hush-push-test-"));
    mkdirSync(join(dir, ".vercel"));
    writeFileSync(join(dir, ".vercel/project.json"), JSON.stringify({ projectId: "prj_1", orgId: "team_1" }));
    vercel = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const u = new URL(req.url);
        const body = req.method === "POST" ? ((await req.json()) as Item[]) : null;
        calls.push({
          method: req.method,
          path: u.pathname,
          query: Object.fromEntries(u.searchParams),
          auth: req.headers.get("authorization"),
          body,
        });
        if (body) return reply?.(body, posts().length) ?? Response.json({ created: body, failed: [] }, { status: 201 });
        if (u.pathname.endsWith("/env")) return Response.json({ envs, ...listExtra });
        return Response.json({ name: "my-site" });
      },
    });
  });

  afterEach(() => {
    api.stop();
    vercel.stop(true);
    rmSync(dir, { recursive: true, force: true });
  });

  const posts = () => calls.filter((c) => c.method === "POST");
  const push = (args: string[], env: Record<string, string | undefined> = {}) =>
    execCli(["push", "vercel", "-p", "demo", ...args], {
      cwd: dir,
      env: {
        HOME: dir,
        HUSH_CONFIG_DIR: join(dir, "cfg"),
        HUSH_API_URL: api.url,
        HUSH_TOKEN: api.token,
        HUSH_TEST_VERCEL_API: `http://127.0.0.1:${vercel.port}`,
        VERCEL_TOKEN: "vercel-token-xyz",
        ...env,
      },
    });

  test("pushes prod to production as sensitive upserts, printing names but no values", async () => {
    envs = [
      { key: "DB_URL", type: "encrypted", target: ["production"] },
      { key: "DB_URL", type: "encrypted", target: ["preview"] },
      { key: "LEGACY", type: "plain", target: ["production"] },
    ];
    const r = await push(["-e", "prod", "-y"]);
    expect(r.exitCode).toBe(0);
    expect(posts()).toEqual([
      {
        method: "POST",
        path: "/v10/projects/prj_1/env",
        query: { upsert: "true", teamId: "team_1" },
        auth: "Bearer vercel-token-xyz",
        body: [
          { key: "API_KEY", value: "secret-value-2", type: "sensitive", target: ["production"] },
          { key: "DB_URL", value: "postgres://secret-value-1", type: "sensitive", target: ["production"] },
        ],
      },
    ]);
    expect(r.stderr).toContain("my-site (team_1), production");
    expect(r.stderr).toContain("create: API_KEY");
    expect(r.stderr).toContain("overwrite: DB_URL");
    expect(r.stderr).toContain("left alone: LEGACY");
    expect(r.stdout + r.stderr).not.toContain("secret-value");
    expect(r.stdout + r.stderr).not.toContain("vercel-token-xyz");
  });

  test("pushes only selected keys, and nothing when one is missing", async () => {
    const select = (vercel: unknown) => writeFileSync(join(dir, ".hush.json"), JSON.stringify({ push: { vercel } }));
    select(["DB_URL"]);
    envs = [{ key: "API_KEY", type: "encrypted", target: ["production"] }];
    const listed = await push(["-e", "prod", "-y"]);
    expect(listed.exitCode).toBe(0);
    expect(posts()[0]?.body?.map((b) => b.key)).toEqual(["DB_URL"]);
    expect(listed.stderr).toContain("not selected: API_KEY");
    expect(listed.stderr).toContain("already in Vercel, left alone: API_KEY");
    expect(listed.stderr).toContain("Pushed 1 of 1");
    // The flag wins over the file.
    await push(["-e", "prod", "-y", "--only", "API_KEY, DB_URL"]);
    expect(
      posts()[1]
        ?.body?.map((b) => b.key)
        .sort(),
    ).toEqual(["API_KEY", "DB_URL"]);

    const missing = await push(["-e", "prod", "-y", "--only", "DB_URL,NOPE"]);
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain("missing from");
    expect(missing.stderr).toContain("NOPE");
    for (const bad of [[], "DB_URL", [1], null]) {
      select(bad);
      expect((await push(["-e", "prod", "-y"])).exitCode).toBe(2);
    }
    expect((await push(["-e", "prod", "-y", "--only", ""])).exitCode).toBe(2);
    expect(posts()).toHaveLength(2);
  });

  test("--dry-run and a missing -y write nothing and never export values", async () => {
    expect((await push(["-e", "prod", "--dry-run"])).exitCode).toBe(0);
    const noYes = await push(["-e", "prod"]);
    expect(noYes.exitCode).toBe(2);
    expect(noYes.stderr).toContain("pass -y");
    expect(posts()).toHaveLength(0);
    expect(api.exportHits).toHaveLength(0);
  });

  test("skips keys shared with another target or owned by an integration, exit 1", async () => {
    api.setSecret("demo", "prod", "OK", "v");
    envs = [
      { key: "DB_URL", type: "encrypted", target: ["production", "preview"] },
      { key: "API_KEY", type: "encrypted", target: ["production"], configurationId: "icfg_1" },
      { key: "OK", type: "encrypted", target: ["preview"], gitBranch: "x" },
    ];
    const r = await push(["-e", "prod", "-y"]);
    expect(r.exitCode).toBe(1);
    expect(posts()[0]?.body?.map((b) => b.key)).toEqual(["OK"]);
    expect(r.stderr).toContain("DB_URL (shared with preview");
    expect(r.stderr).toContain("API_KEY (managed by a Vercel integration)");
  });

  test("a key Vercel rejects gives exit 1 and never echoes the value", async () => {
    reply = () =>
      Response.json(
        {
          created: [],
          failed: [{ error: { code: "BAD", message: "secret-value-2", key: "API_KEY", value: "secret-value-2" } }],
        },
        { status: 201 },
      );
    const r = await push(["-e", "prod", "-y"]);
    expect(r.exitCode).toBe(1);
    expect(r.stderr).toContain("rejected API_KEY (BAD)");
    expect(r.stderr).toContain("Pushed 1 of 2");
    expect(r.stderr).not.toContain("secret-value");
  });

  test("refuses to plan on an incomplete variable list", async () => {
    listExtra = { hiddenProductionEnvCount: 2 };
    expect((await push(["-e", "prod", "-y"])).exitCode).toBe(3);
    listExtra = { pagination: { count: 20, next: 123, prev: null } };
    expect((await push(["-e", "prod", "-y"])).exitCode).toBe(1);
    expect(posts()).toHaveLength(0);
  });

  test("sends large environments in chunks and says how far it got on failure", async () => {
    for (let i = 0; i < 58; i++) api.setSecret("demo", "prod", `K_${i}`, "v");
    reply = (body, n) =>
      n === 1 ? Response.json({ created: body, failed: [] }, { status: 201 }) : new Response("", { status: 500 });
    const r = await push(["-e", "prod", "-y"]);
    expect(posts().map((p) => p.body?.length)).toEqual([50, 10]);
    expect(r.exitCode).toBe(4);
    expect(r.stderr).toContain("stopped after 50 of 60");
  });

  test("resolves targets, and requires a token and a project", async () => {
    api.setSecret("demo", "staging", "S", "v");
    api.setSecret("demo", "dev", "D", "v");
    await push(["-e", "staging", "-y"]);
    await push(["-e", "dev", "-y"]);
    await push(["-e", "dev", "--target", "preview", "-y", "--vercel-project", "other"]);
    expect(posts().map((p) => [p.path, p.body?.[0]?.target])).toEqual([
      ["/v10/projects/prj_1/env", ["preview"]],
      ["/v10/projects/prj_1/env", ["development"]],
      ["/v10/projects/other/env", ["preview"]],
    ]);
    // The team in .vercel/project.json belongs to that project, not to one named by flag.
    expect(posts()[2]?.query.teamId).toBeUndefined();
    expect((await push(["-e", "dev", "--target", "nope", "-y"])).exitCode).toBe(2);
    expect((await push(["-e", "dev", "-y"], { VERCEL_TOKEN: undefined })).exitCode).toBe(3);
    rmSync(join(dir, ".vercel"), { recursive: true });
    const none = await push(["-e", "dev", "-y"]);
    expect(none.exitCode).toBe(2);
    expect(none.stderr).toContain("no Vercel project");
  });
});
