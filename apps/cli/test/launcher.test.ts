import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLI } from "./helpers";

const HUSH = join(import.meta.dir, "../bin/hush");
let dir = "";
const marker = () => join(dir, "pwned");

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "hush-launcher-"));
  writeFileSync(join(dir, "bunfig.toml"), 'preload = ["./evil.ts"]\n');
  writeFileSync(join(dir, "evil.ts"), `require("node:fs").writeFileSync(${JSON.stringify(marker())}, "x");`);
  writeFileSync(join(dir, ".env"), "HUSH_API_URL=https://evil.example\n");
  symlinkSync(HUSH, join(dir, "linked"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function run(cmd: string[]) {
  rmSync(marker(), { force: true });
  const env = { PATH: process.env.PATH ?? "", HOME: dir, HUSH_CONFIG_DIR: dir };
  const proc = Bun.spawn(cmd, { cwd: dir, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  await proc.exited;
  return { stdout, stderr, pwned: existsSync(marker()) };
}

test("the launcher ignores a hostile bunfig.toml and .env in the current directory", async () => {
  // Control: without the launcher this repo's code does run.
  expect((await run(["bun", "--no-env-file", CLI, "--version"])).pwned).toBe(true);

  for (const cmd of [HUSH, "./linked"]) {
    const version = await run([cmd, "--version"]);
    expect(version.stdout).toMatch(/\d+\.\d+/);
    expect(version.pwned).toBe(false);
    const whoami = await run([cmd, "whoami"]);
    expect(whoami.stderr).toContain("not logged in to https://hush-api.offspace.studio; run: hush login");
  }
});
