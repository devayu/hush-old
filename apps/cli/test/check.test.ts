import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { findUses } from "../src/code-uses";
import { suspect } from "../src/commands/check";
import { startApi, type User } from "./api";
import { execCli } from "./helpers";

let me: User;
let server: ReturnType<typeof Bun.serve>;
let url = "";
const temps: string[] = [];
beforeAll(async () => {
  ({ me, server, url } = await startApi());
});
afterAll(() => {
  server.stop(true);
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

function app(files: Record<string, string>, git = false) {
  const dir = mkdtempSync(join(tmpdir(), "hush-check-"));
  temps.push(dir);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  if (git) Bun.spawnSync(["git", "init", "-q"], { cwd: dir });
  return dir;
}

test("finds the ways code reads a key, and where", () => {
  const { needed, optional, dynamic } = findUses(
    app({
      "app/route.ts": "// process.env.COMMENTED\n/*\n process.env.BLOCK\n*/\nstripe(process.env.STRIPE_KEY!);\n",
      "src/a.tsx": 'const a = import.meta.env.VITE_URL, b = Bun.env["BUN_KEY"], c = process.env?.CHAINED;',
      "src/b.mjs": "const { ONE, TWO: two,\n THREE = 'x' } = process.env;\nDeno.env.get('DENO_KEY');",
      "src/c.svelte": 'import { SVELTE_KEY } from "$env/static/private";',
      "src/d.js": [
        "const port = process.env.PORT ?? 3000;",
        'const x = process.env.HAS_DEFAULT || "x";',
        'if (process.env.FLAG) log(); if (process.env.DEBUG === "1") log();',
        "process.env.WRITTEN = '1';",
        "if (!process.env.MUST) {\n  throw new Error('no');\n}",
        "if (!process.env.MAY) warn();",
        "const v = process.env[name];",
      ].join("\n"),
    }),
  );
  expect([...needed.keys()].sort()).toEqual(
    ["BUN_KEY", "CHAINED", "DENO_KEY", "MUST", "ONE", "STRIPE_KEY", "SVELTE_KEY", "TWO", "VITE_URL"].sort(),
  );
  expect(needed.get("STRIPE_KEY")).toEqual([{ file: "app/route.ts", line: 5 }]);
  expect([...optional].sort()).toEqual(["DEBUG", "FLAG", "HAS_DEFAULT", "MAY", "THREE"]);
  expect(dynamic).toBe(true);
});

test("does not look at packages, builds, tests or ignored files", () => {
  const files = {
    ".gitignore": "secret-notes.ts\n",
    "secret-notes.ts": "process.env.IGNORED",
    "node_modules/x/index.js": "process.env.PACKAGE",
    "dist/index.js": "process.env.BUILT",
    "src/a.test.ts": "process.env.TESTED",
    "e2e/run.ts": "process.env.E2E",
    "src/a.ts": "process.env.REAL",
  };
  expect([...findUses(app(files, true)).needed.keys()]).toEqual(["REAL"]);
  expect([...findUses(app(files)).needed.keys()].sort()).toEqual(["IGNORED", "REAL"]);
});

test("knows a value that is in the wrong place", () => {
  expect(suspect("STRIPE_KEY", "sk_test_1", true)).toBe("test key in prod");
  expect(suspect("STRIPE_KEY", "sk_test_1", false)).toBeNull();
  expect(suspect("STRIPE_KEY", "sk_live_1", false)).toBe("live key outside prod");
  expect(suspect("DB", "postgres://a:b@localhost:5432/x", true)).toBe("points to your own computer");
  expect(suspect("DB", "postgres://a:b@localhost.example.com/x", true)).toBeNull();
  expect(suspect("NEXT_PUBLIC_SERVICE_ROLE_KEY", null, true)).toContain("in the browser");
  expect(suspect("VITE_KEY", "sk-abc", true)).toContain("in the browser");
  expect(suspect("NEXT_PUBLIC_STRIPE_KEY", "pk_live_1", true)).toBeNull();
  expect(suspect("KEY", "your-key-here", false)).toBe("looks like a placeholder");
});

test("stops a deploy that lacks a key, and says what else looks wrong", async () => {
  const cwd = app({
    "src/pay.ts": "charge(process.env.STRIPE_KEY, process.env.WEBHOOK_SECRET)",
    "docker-compose.yml": "environment:\n  - COMPOSE_KEY\n",
    ".env.example": "STRIPE_KEY=\nFROM_EXAMPLE=\n",
  });
  const env = { HOME: cwd, HUSH_CONFIG_DIR: join(cwd, ".config"), HUSH_API_URL: url, HUSH_TOKEN: me.token };
  const headers = { authorization: `Bearer ${me.token}`, "content-type": "application/json" };
  const at = `${url}/v1/orgs/${me.orgSlug}/projects`;
  await fetch(at, { method: "POST", headers, body: JSON.stringify({ slug: "shop", name: "shop" }) });
  const save = (upsert: Record<string, string>) =>
    fetch(`${at}/shop/envs/prod/secrets/batch`, {
      method: "POST",
      headers,
      body: JSON.stringify({ upsert, delete: [] }),
    });
  await save({ STRIPE_KEY: "sk_test_hidden", OLD_KEY: "1", COMPOSE_KEY: "1" });

  const bad = await execCli(["check", "-p", "shop", "-e", "prod"], { cwd, env });
  expect(bad.exitCode).toBe(1);
  expect(bad.stdout).toMatch(/^Missing +WEBHOOK_SECRET +used in src\/pay\.ts:1$/m);
  expect(bad.stdout).toMatch(/^Missing +FROM_EXAMPLE /m);
  expect(bad.stdout).toMatch(/^Unused +OLD_KEY /m);
  expect(bad.stdout).not.toContain("COMPOSE_KEY");
  expect(bad.stdout).toMatch(/^Suspect +STRIPE_KEY +test key in prod$/m);
  expect(bad.stdout + bad.stderr).not.toContain("hidden");

  await save({ WEBHOOK_SECRET: "1", FROM_EXAMPLE: "1" });
  const names = await execCli(["check", "-p", "shop", "-e", "prod", "--names-only"], { cwd, env });
  expect(names.exitCode).toBe(0);
  expect(names.stdout).not.toContain("Suspect");
  expect(names.stderr).toContain("shop/prod has all the keys the code needs");
});
