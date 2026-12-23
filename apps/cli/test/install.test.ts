import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "hush-install-"));
const site = join(root, "site");
let tamper = false;
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const file = Bun.file(join(site, new URL(req.url).pathname));
      if (!(await file.exists())) return new Response("", { status: 404 });
      return new Response(tamper && req.url.endsWith("/cli/hush.cjs") ? `${await file.text()}//x` : file);
    },
  });
  const build = Bun.spawnSync(["bun", join(import.meta.dir, "../build.ts"), site], {
    env: { ...process.env, HUSH_SITE_ORIGIN: `http://127.0.0.1:${server.port}` },
  });
  expect(build.exitCode).toBe(0);
});
afterAll(() => {
  server.stop(true);
  rmSync(root, { recursive: true, force: true });
});

async function sh(command: string, home: string, path = process.env.PATH ?? "") {
  mkdirSync(home, { recursive: true });
  const proc = Bun.spawn(["/bin/sh", "-c", command], {
    cwd: home,
    env: { HOME: home, PATH: path },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  return { stdout, stderr, code: await proc.exited };
}
const install = () => `curl -fsSL http://127.0.0.1:${server.port}/install | sh`;

test("one line installs a working command, twice in a row", async () => {
  const home = join(root, "home one");
  for (let i = 0; i < 2; i++) {
    const res = await sh(install(), home);
    expect(res.stderr).toBe("");
    expect(res.code).toBe(0);
    expect(res.stdout).toContain("Next: create an API token");
    expect(res.stdout).toContain(`export PATH="${home}/.local/bin:$PATH"`);
  }
  const bin = join(home, ".local/bin/hush");
  expect(statSync(bin).mode & 0o777).toBe(0o755);
  expect(readdirSync(join(home, ".local/bin"))).toEqual(["hush"]);
  expect(readdirSync(join(home, ".local/share/hush"))).toEqual(["hush.cjs"]);
  expect((await sh(`"${bin}" --version`, home)).stdout).toMatch(/^\d+\.\d+\.\d+/);
  // A fresh install talks to hosted hush.
  expect((await sh(`"${bin}" whoami`, home)).stderr).toContain("not logged in to https://hush-api.offspace.studio");
});

test("a changed download installs nothing", async () => {
  tamper = true;
  const home = join(root, "tampered");
  const res = await sh(install(), home);
  tamper = false;
  expect(res.code).toBe(1);
  expect(res.stderr).toContain("doesn't match its checksum");
  expect(readdirSync(join(home, ".local/bin"))).toEqual([]);
  expect(readdirSync(join(home, ".local/share/hush"))).toEqual([]);
});

test("a script cut off halfway does nothing", async () => {
  const text = readFileSync(join(site, "install"), "utf8");
  const cut = join(root, "cut");
  const home = join(root, "cut home");
  for (const part of [0.3, 0.6, 0.95]) {
    writeFileSync(cut, text.slice(0, Math.floor(text.length * part)));
    await sh(`sh "${cut}"`, home);
    expect(existsSync(join(home, ".local"))).toBe(false);
  }
});

test("says what is missing without Node", async () => {
  const res = await sh(`/bin/sh "${join(site, "install")}"`, join(root, "nonode"), "/usr/bin:/bin");
  if (!existsSync("/usr/bin/node")) expect(res.stderr).toContain("hush needs Node.js 20 or newer");
});

test("the installed command ignores files in the folder it runs in", async () => {
  const home = join(root, "hostile");
  await sh(install(), home);
  writeFileSync(join(home, ".env"), "HUSH_API_URL=https://evil.example\n");
  writeFileSync(join(home, "package.json"), '{"type":"module","imports":{"#x":"./evil.js"}}');
  writeFileSync(join(home, "bunfig.toml"), 'preload = ["./evil.ts"]\n');
  const res = await sh(".local/bin/hush whoami", home);
  expect(res.stderr).toContain("not logged in to https://hush-api.offspace.studio");
});
