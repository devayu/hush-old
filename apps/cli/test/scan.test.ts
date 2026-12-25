import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { findProjects, sameValues, worthSharing } from "../src/find-projects";
import { startApi } from "./api";
import { execCli, HUSH } from "./helpers";

const temps: string[] = [];
const servers: ReturnType<typeof Bun.serve>[] = [];
afterAll(() => {
  for (const server of servers) server.stop(true);
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

/** A folder with projects and a hush of its own, so no test meets the limits of another. */
async function code(files: Record<string, string>) {
  const home = mkdtempSync(join(tmpdir(), "hush-scan-"));
  temps.push(home);
  const dir = join(home, "code");
  mkdirSync(dir);
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  for (const [path, text] of Object.entries(files)) write(path, text);
  const { me, server, url } = await startApi();
  servers.push(server);
  const env: Record<string, string> = {
    HOME: home,
    HUSH_CONFIG_DIR: join(home, "config"),
    HUSH_TEST_KEYCHAIN_FILE: join(home, "keychain.json"),
    HUSH_API_URL: url,
    HUSH_TOKEN: me.token,
    HUSH_NO_BROWSER: "1",
  };
  const call = (path: string, init: RequestInit = {}) =>
    fetch(`${url}/v1/orgs/${me.orgSlug}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${me.token}`, "content-type": "application/json" },
    });
  return {
    me,
    dir,
    write,
    call,
    has: (path: string) => existsSync(join(dir, path)),
    file: (path: string) => readFileSync(join(dir, path), "utf8"),
    git: (cwd: string, ...args: string[]) =>
      Bun.spawnSync(["git", "-c", "user.name=x", "-c", "user.email=x@x.dev", ...args], { cwd: join(dir, cwd) }),
    scan: (...args: string[]) => execCli(["scan", dir, ...args], { cwd: home, env }),
    read: async (project: string, envSlug = "dev") =>
      (await (await call(`/projects/${project}/envs/${envSlug}/export`)).json()) as Record<string, string>,
    json: async (path: string) => (await (await call(path)).json()) as never,
    /** Runs it in a terminal and presses keys whenever a text shows up. */
    async press(steps: [text: string, keys: string][]) {
      let screen = "";
      let from = 0;
      const left = [...steps];
      const proc = Bun.spawn([...HUSH, "scan", dir], {
        cwd: home,
        env: { PATH: process.env.PATH ?? "", NODE_ENV: "test", ...env },
        terminal: {
          cols: 120,
          rows: 30,
          data(terminal, data) {
            screen += new TextDecoder().decode(data);
            const [text = "", keys = ""] = left[0] ?? [];
            const at = text ? screen.indexOf(text, from) : -1;
            if (at === -1) return;
            from = at + text.length;
            left.shift();
            terminal.write(keys);
          },
        },
      });
      const exitCode = await proc.exited;
      expect(left).toEqual([]);
      return { exitCode, screen };
    },
  };
}
type Shared = { keys: { key: string; values: Record<string, unknown>; usedBy: { project: string; env: string }[] }[] };

const OPENAI = "sk-proj-0123456789abcdef";
const DOWN = "\x1b[B";

test("twenty projects come in at once, and a value they share is kept once", async () => {
  const files: Record<string, string> = {};
  for (let i = 1; i <= 20; i++) {
    files[`app-${i}/.env`] = `OPENAI_API_KEY=${OPENAI}\nOWN=own-value-of-${i}\nPORT=3000\n`;
    if (i <= 5) files[`app-${i}/.env.production`] = `OPENAI_API_KEY=${OPENAI}\nOWN=live-value-of-${i}\n`;
  }
  const c = await code(files);
  const { stderr, exitCode } = await c.scan("-y");
  expect(stderr).toContain("20 projects, 25 env files, 70 keys");
  expect(stderr).toContain("Saved     1 shared key: OPENAI_API_KEY");
  expect(stderr).toContain("Created   app-1: 3 keys in dev (1 shared), 2 keys in prod (1 shared)");
  expect(stderr).not.toContain(OPENAI);
  expect(exitCode).toBe(0);
  expect(await c.read("app-20")).toEqual({ OPENAI_API_KEY: OPENAI, OWN: "own-value-of-20", PORT: "3000" });
  expect(await c.read("app-3", "prod")).toEqual({ OPENAI_API_KEY: OPENAI, OWN: "live-value-of-3" });
  expect(JSON.parse(c.file("app-7/.hush.json"))).toMatchObject({ project: "app-7", org: c.me.orgSlug });
  expect(c.has("app-1/.env")).toBe(true);

  const { keys } = (await c.json("/shared")) as Shared;
  expect(keys.map((k) => k.key)).toEqual(["OPENAI_API_KEY"]);
  expect(keys[0]?.usedBy).toHaveLength(25);
  // One change reaches them all.
  const put = await c.call("/projects/@shared/envs/dev/secrets/OPENAI_API_KEY", {
    method: "PUT",
    body: JSON.stringify({ value: "sk-new" }),
  });
  expect(put.status).toBe(200);
  expect((await c.read("app-1")).OPENAI_API_KEY).toBe("sk-new");
  expect((await c.read("app-20")).OPENAI_API_KEY).toBe("sk-new");
}, 60_000);

test("again it adds what is new, and a value hush already has can become shared", async () => {
  const c = await code({ "one/.env": `KEY=${OPENAI}\nA=1\n`, "two/.env": `KEY=${OPENAI}\n` });
  expect((await c.scan("-y", "--no-shared")).exitCode).toBe(0);
  expect(((await c.json("/shared")) as Shared).keys).toEqual([]);

  c.write("one/.env", `KEY=${OPENAI}\nA=2\nB=1\n`);
  c.write("three/.env", `OTHER_NAME=${OPENAI}\n`);
  const again = await c.scan("-y");
  expect(again.stderr).toContain("Kept      what hush has in one dev for A.");
  expect(again.stderr).toContain("Updated   one: 2 keys in dev (1 shared)");
  expect(again.exitCode).toBe(0);
  expect(await c.read("one")).toEqual({ KEY: OPENAI, A: "1", B: "1" });
  expect(await c.read("three")).toEqual({ OTHER_NAME: OPENAI });
  expect(((await c.json("/shared")) as Shared).keys[0]?.usedBy.map((u) => u.project)).toEqual(["one", "three", "two"]);

  const third = await c.scan("-y");
  expect(third.stderr).toContain("Updated   three: nothing new");
  expect(third.stderr).not.toContain("shared key:");
}, 30_000);

test("a shared key with another value is left alone", async () => {
  const c = await code({ "one/.env": `KEY=${OPENAI}\n`, "two/.env": `KEY=${OPENAI}\n` });
  await c.call("/projects/@shared/envs/dev/secrets/KEY", { method: "PUT", body: JSON.stringify({ value: "older" }) });
  const { stderr, exitCode } = await c.scan("-y");
  expect(stderr).toContain("the shared key KEY has another value in dev");
  expect(exitCode).toBe(0);
  expect(await c.read("one")).toEqual({ KEY: OPENAI });
  expect(((await c.json("/shared")) as Shared).keys[0]?.usedBy).toEqual([]);
}, 20_000);

test("--dry-run needs no account, and without a yes nothing is sent", async () => {
  const c = await code({ "one/.env": `KEY=${OPENAI}\n`, "two/.env": `KEY=${OPENAI}\n` });
  const bare = { HOME: c.dir, HUSH_CONFIG_DIR: join(c.dir, "nothing"), HUSH_API_URL: "http://127.0.0.1:9" };
  const dry = await execCli(["scan", "--dry-run"], { cwd: c.dir, env: { ...bare, HOME: dirname(c.dir) } });
  expect(dry.exitCode).toBe(0);
  expect(dry.stderr).toContain("KEY  2 projects: one, two");
  expect(dry.stderr).not.toContain(OPENAI);
  const unsure = await c.scan();
  expect(unsure.exitCode).toBe(2);
  expect(unsure.stderr).toContain("nothing was changed yet; run hush scan -y");
  expect(((await c.json("/projects")) as { projects: unknown[] }).projects).toEqual([]);
  expect(c.has("one/.hush.json")).toBe(false);
  // The home folder holds far more than projects.
  expect((await execCli(["scan"], { cwd: c.dir, env: bare })).exitCode).toBe(2);
}, 20_000);

test("in a terminal you choose the projects and the shared keys", async () => {
  const same = `KEY=${OPENAI}\nTOKEN=tok_0123456789\n`;
  const c = await code({ "a/.env": same, "b/.env": same, "c/.env": same });
  const { screen, exitCode } = await c.press([
    // Not b, and not the first shared key.
    ["3 chosen", `${DOWN} \r`],
    ["2 chosen", " \r"],
  ]);
  expect(exitCode).toBe(0);
  expect(screen).toContain("Done. 2 projects in hush.");
  expect(screen).not.toContain(OPENAI);
  const { projects } = (await c.json("/projects")) as { projects: { slug: string }[] };
  expect(projects.map((p) => p.slug).sort()).toEqual(["a", "c"]);
  expect(await c.read("a")).toEqual({ KEY: OPENAI, TOKEN: "tok_0123456789" });
  expect(((await c.json("/shared")) as Shared).keys.map((k) => k.key)).toEqual(["TOKEN"]);
}, 30_000);

test("backing out of the list changes nothing", async () => {
  const c = await code({ "a/.env": "A=1\n" });
  const { screen, exitCode } = await c.press([["1 chosen", "\x1b"]]);
  expect(exitCode).toBe(0);
  expect(screen).toContain("Nothing was changed.");
  expect(c.has("a/.hush.json")).toBe(false);
}, 20_000);

test("at a limit it says what was left out, and the rest still comes in", async () => {
  const c = await code({ "known/.env": "A=1\n" });
  expect((await c.scan("-y")).exitCode).toBe(0);
  for (let i = 0; i < 98; i++) {
    await c.call("/projects", { method: "POST", body: JSON.stringify({ slug: `p-${i}`, name: "p" }) });
  }
  c.write("known/.env", "A=1\nB=1\n");
  for (const name of ["x", "y", "z"]) c.write(`${name}/.env`, "A=1\n");
  const { stderr, exitCode } = await c.scan("-y");
  expect(exitCode).toBe(1);
  expect(stderr).toContain("Created   x: 1 key in dev");
  expect(stderr).toContain("Left out  y, z: You can have 100 projects. Delete one first.");
  expect(await c.read("known")).toEqual({ A: "1", B: "1" });
  expect(c.has("y/.hush.json")).toBe(false);

  expect((await c.call("/projects/p-1", { method: "DELETE" })).status).toBe(204);
  expect((await c.scan("-y")).stderr).toContain("Left out  z:");
  expect(await c.read("y")).toEqual({ A: "1" });
}, 60_000);

test("a repo can't decide where your keys go", async () => {
  const c = await code({
    "mine/.env": "A=1\n",
    "elsewhere/.env": "A=1\n",
    "elsewhere/.hush.json": '{"api":"https://evil.example","project":"mine"}',
    "theirs/.env": "A=1\n",
    "theirs/.hush.json": '{"org":"someone","project":"mine"}',
    "sneaky/.env": "NODE_OPTIONS=--require=./x.js\n",
    "sneaky/.hush.json": '{"project":"mine"}',
    "broken/.env": "A=1\n",
    "broken/.hush.json": '{"project":"../x"}',
  });
  c.git("sneaky", "init", "-q");
  c.git("sneaky", "add", ".");
  c.git("sneaky", "commit", "-qm", "x");
  const { stderr, exitCode } = await c.scan("-y");
  expect(exitCode).toBe(1);
  expect(stderr).toContain("Left out  sneaky: the env file came with the repo.");
  expect(stderr).toContain("git has sneaky/.env in its history");
  expect(stderr).toContain("Left out  elsewhere: .hush.json names another hush");
  expect(stderr).toContain("Left out  theirs: .hush.json names a project your account can't open");
  expect(stderr).toContain("Skipped   broken: its .hush.json can't be used");
  expect(await c.read("mine")).toEqual({ A: "1" });
}, 20_000);

test("a project of the same name that it didn't make is not touched", async () => {
  const c = await code({ "shop/.env": "A=1\n" });
  await c.call("/projects", { method: "POST", body: JSON.stringify({ slug: "shop", name: "shop" }) });
  const { stderr, exitCode } = await c.scan("-y");
  expect(exitCode).toBe(1);
  expect(stderr).toContain("hush already has a project shop.");
  expect(await c.read("shop")).toEqual({});
}, 20_000);

test("finds nested projects, and stays out of what tools made and what lies outside", async () => {
  const c = await code({
    "mono/.env": "ROOT=1\n",
    "mono/apps/web/.env": "WEB=1\n",
    "mono/node_modules/pkg/.env": "NO=1\n",
    "mono/dist/.env": "NO=1\n",
    ".hidden/.env": "NO=1\n",
    "empty/.env": "A=\n",
    "first/shop/.env": "A=1\n",
    "second/shop/.env": "A=1\n",
    "../outside/.env": "NO=1\n",
  });
  symlinkSync(join(c.dir, "../outside"), join(c.dir, "link"));
  c.git("mono", "init", "-q");
  const { found } = findProjects(c.dir);
  expect(found.map((p) => [p.path, p.name])).toEqual([
    ["first/shop", "shop"],
    ["mono", "mono"],
    ["mono/apps/web", "mono-web"],
    ["second/shop", "shop-2"],
  ]);
  expect((await c.scan("-y")).stderr).toContain("Added     mono/.env, mono/apps/web/.env to .gitignore");
  expect(c.file("mono/.gitignore")).toBe(".env\napps/web/.env\n");
}, 20_000);

test("only values that look like secrets are offered as one key", () => {
  for (const v of [OPENAI, "whsec_abcdefghijkl", "postgres://u:p@db.example/app"]) expect(worthSharing(v)).toBe(true);
  for (const v of [
    "true",
    "3000",
    "production",
    "developmentmode",
    "http://localhost:3000",
    "postgres://postgres:postgres@localhost:5432/app",
    "https://api.example.com/v1",
    "postgres://$DB_HOST/app",
    "your-api-key-here",
    "xxxxxxxxxxxxxxxx",
  ]) {
    expect(worthSharing(v)).toBe(false);
  }
});

test("when two values want one name, the one with more projects gets it", () => {
  const project = (name: string, values: Record<string, string>) => ({
    name,
    folder: {
      sets: [{ env: "dev", files: [], conflicts: [], values: new Map(Object.entries(values)) }],
      examples: [],
      skipped: [],
    },
  });
  const [a, b] = ["sk_first_0123456789", "sk_second_0123456789"];
  const same = sameValues([
    project("1", { KEY: b }),
    project("2", { KEY: b }),
    project("3", { KEY: a }),
    project("4", { KEY: a }),
    project("5", { KEY_FOR_ALL: a }),
    project("6", { KEY: "sk_nobody_else_has_it" }),
  ]);
  expect(same).toHaveLength(1);
  expect(same[0]).toMatchObject({ key: "KEY", value: a });
  expect(same[0]?.uses.map((u) => u.project)).toEqual(["3", "4", "5"]);
});
