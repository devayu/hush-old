import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ApiHelpers, type App, startApi, type User } from "./api";
import { execCli, HUSH } from "./helpers";

let api: ApiHelpers;
let t: App;
let me: User;
let server: ReturnType<typeof Bun.serve>;
let url = "";
const temps: string[] = [];

beforeAll(async () => {
  ({ api, t, me, server, url } = await startApi());
});
afterAll(() => {
  server.stop(true);
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

let n = 0;
function project(files: Record<string, string>, { signedIn = true, git = false } = {}) {
  const home = mkdtempSync(join(tmpdir(), "hush-up-"));
  temps.push(home);
  const name = `shop-${++n}`;
  const dir = join(home, name);
  mkdirSync(dir);
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  const run = (...args: string[]) =>
    Bun.spawnSync(["git", "-c", "user.name=x", "-c", "user.email=x@x.dev", ...args], { cwd: dir });
  if (git) run("init", "-q");
  const env: Record<string, string> = {
    HOME: home,
    HUSH_CONFIG_DIR: join(home, "config"),
    HUSH_TEST_KEYCHAIN_FILE: join(home, "keychain.json"),
    HUSH_API_URL: url,
    HUSH_NO_BROWSER: "1",
  };
  if (signedIn) env.HUSH_TOKEN = me.token;
  return {
    name,
    dir,
    git: run,
    file: (file: string) => readFileSync(join(dir, file), "utf8"),
    has: (file: string) => existsSync(join(dir, file)),
    up: (...args: string[]) => execCli(["up", ...args], { cwd: dir, env }),
    async read(envSlug = "dev", slug = name): Promise<Record<string, string>> {
      const res = await fetch(`${url}/v1/orgs/${me.orgSlug}/projects/${slug}/envs/${envSlug}/export`, {
        headers: { authorization: `Bearer ${me.token}` },
      });
      return (await res.json()) as Record<string, string>;
    },
    /** Runs it in a terminal and types an answer whenever a question shows up. */
    async ask(answers: [question: string, answer: string][], args: string[] = [], onText?: (text: string) => void) {
      let screen = "";
      let from = 0;
      const left = [...answers];
      const proc = Bun.spawn([...HUSH, "up", ...args], {
        cwd: dir,
        env: { PATH: process.env.PATH ?? "", NODE_ENV: "test", ...env },
        terminal: {
          cols: 200,
          data(terminal, data) {
            screen += new TextDecoder().decode(data);
            onText?.(screen);
            const [question = "", answer = ""] = left[0] ?? [];
            const at = question ? screen.indexOf(question, from) : -1;
            if (at === -1) return;
            from = at + question.length;
            left.shift();
            terminal.write(`${answer}\r`);
          },
        },
      });
      const exitCode = await proc.exited;
      expect(left).toEqual([]);
      return { exitCode, screen };
    },
  };
}

test("one command makes the project, brings in the files and pins the folder", async () => {
  const p = project(
    {
      ".env.local": "API_KEY=sk_test_1\nEMPTY=\n",
      ".env.production": 'API_KEY=sk_live_1\nPEM="a\nb"\n',
      ".env.example": "API_KEY=\nDATABASE_URL=\n",
      "package.json": '{"scripts":{"dev":"next dev"}}',
      "bun.lock": "",
    },
    { git: true },
  );
  p.git("remote", "add", "origin", `https://github.com/me/${p.name}.git`);
  const { stderr, exitCode } = await p.up("-y");
  expect(stderr).toContain(`${me.orgSlug}/${p.name} (new)`);
  expect(stderr).toContain("Left out  .env.local: EMPTY is empty");
  expect(stderr).toContain("Missing   DATABASE_URL");
  expect(stderr).toContain("Done. Start with: hush run -- bun run dev");
  expect(stderr).not.toContain("sk_");
  expect(exitCode).toBe(0);
  expect(await p.read()).toEqual({ API_KEY: "sk_test_1" });
  expect(await p.read("prod")).toEqual({ API_KEY: "sk_live_1", PEM: "a\nb" });
  expect(JSON.parse(p.file(".hush.json"))).toEqual({
    api: url,
    org: me.orgSlug,
    project: p.name,
    environment: "dev",
    required: ["API_KEY"],
  });
  expect(p.file(".gitignore")).toBe(".env.local\n.env.production\n");
  expect(p.has(".env.local")).toBe(true);
}, 20_000);

test("again it adds what is new, and replaces nothing unless told to", async () => {
  const p = project({ ".env": "A=1\nB=1\n" });
  expect((await p.up("-y")).exitCode).toBe(0);
  writeFileSync(join(p.dir, ".env"), "A=2\nB=1\nC=1\n");
  const again = await p.up("-y");
  expect(again.stderr).toContain("dev: 1 new, 1 already in hush, 1 different: A");
  expect(again.stderr).toContain("Kept what hush has in dev for A.");
  expect(await p.read()).toEqual({ A: "1", B: "1", C: "1" });
  expect((await p.up("-y", "--overwrite")).exitCode).toBe(0);
  expect(await p.read()).toEqual({ A: "2", B: "1", C: "1" });
  // Nothing left to do, so nothing to confirm either.
  expect((await p.up()).exitCode).toBe(0);
}, 20_000);

test("without a terminal it shows the plan and changes nothing", async () => {
  const p = project({ ".env": "A=1\n" });
  const { stderr, exitCode } = await p.up();
  expect(exitCode).toBe(2);
  expect(stderr).toContain("-> dev");
  expect(stderr).toContain("run hush up -y");
  expect(p.has(".hush.json")).toBe(false);
  expect(await p.read()).toHaveProperty("error");
});

test("a project with the same name is not taken for this one", async () => {
  const mine = project({ ".env": "A=1\n" });
  expect((await mine.up("-y")).exitCode).toBe(0);
  const other = project({ ".env": "A=2\nB=2\n", "package.json": `{"name":"${mine.name}"}` });
  const { stderr, exitCode } = await other.up("-y");
  expect(exitCode).toBe(2);
  expect(stderr).toContain(`already has a project ${mine.name}`);
  expect(await mine.read()).toEqual({ A: "1" });
  expect((await other.up("-y", "-p", other.name)).exitCode).toBe(0);
  expect(await other.read()).toEqual({ A: "2", B: "2" });
}, 20_000);

test("a repo that names someone else's project gets nothing, and neither does the project", async () => {
  const p = project({
    ".env": "A=1\n",
    ".hush.json": '{"org":"someone","project":"theirs","environment":"dev"}',
  });
  const { stderr, exitCode } = await p.up("-y");
  expect(exitCode).toBe(1);
  expect(stderr).toContain("someone/theirs, which your account can't open");
});

test("says when a file is in git's history", async () => {
  const p = project({ ".env": "A=1\n" }, { git: true });
  p.git("add", ".env");
  p.git("commit", "-qm", "oops");
  p.git("rm", "-q", "--cached", ".env");
  p.git("commit", "-qm", "gone");
  const { stderr } = await p.up("-y");
  expect(stderr).toContain("git has .env in its history");
});

test("on a new computer it signs in, then asks before each step", async () => {
  const p = project({ ".env": "A=1\nB=1\n", ".env.local": "A=2\n" }, { signedIn: false });
  let approving = false;
  const { screen, exitCode } = await p.ask(
    [
      ["Take .env.local, as your framework does?", "n"],
      ["Import 2 keys?", ""],
      ["hush has everything in .env. Delete it?", "y"],
    ],
    [],
    (text) => {
      const id = /\/connect\?request=([\w-]+)\r?\n/.exec(text)?.[1];
      if (id && !approving) {
        approving = true;
        void api
          .browser(t, me.cookie)
          .post(`/v1/orgs/${me.orgSlug}/cli-logins/${id}/approve`, { scope: "write", password: api.TEST_PASSWORD });
      }
    },
  );
  expect(screen).toContain("Logged in to");
  expect(screen).toContain("Deleted   .env");
  expect(exitCode).toBe(0);
  expect(await p.read()).toEqual({ A: "1", B: "1" });
  expect(p.has(".env")).toBe(false);
  // Its value for A is not in hush, so it is not offered.
  expect(p.has(".env.local")).toBe(true);
}, 20_000);

test("no means no", async () => {
  const p = project({ ".env": "A=1\n" });
  const refused = await p.ask([["Import 1 key?", "n"]]);
  expect(refused.screen).toContain("Nothing was changed.");
  expect(p.has(".hush.json")).toBe(false);
  const kept = await p.ask([
    ["Import 1 key?", "y"],
    ["Delete it?", ""],
  ]);
  expect(kept.exitCode).toBe(0);
  expect(p.has(".env")).toBe(true);
}, 20_000);
