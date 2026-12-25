import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { WEB_PORT } from "../services/hush.ts";
import { startRelay } from "../services/relay.ts";
import { expect, test, unique } from "./support/fixtures.ts";

const print = (name: string) => ["node", "-e", `process.stdout.write(process.env.${name} ?? "unset")`];

test.describe("the hush command", () => {
  test("hush up brings a folder with env files into a new project", async ({ computer, me, newToken, services }) => {
    const env = { HUSH_TOKEN: await newToken() };
    const name = unique("shop");
    await writeFile(join(computer.app, ".env.local"), "API_KEY=from-a-file\n");
    const up = await computer.hush(["up", "-y", "-p", name], { env });
    expect(up.stderr).toContain(`${me.org}/${name} (new)`);
    expect(up.code).toBe(0);
    const ran = await computer.hush(["run", "--", ...print("API_KEY")], { env });
    expect(ran.stdout).toBe("from-a-file");
    const { status } = await services.hush.call(me, "GET", `/v1/orgs/${me.org}/projects/${name}`);
    expect(status).toBe(200);
  });

  test("a day of work: sign in, connect a folder, change secrets, run the app, sign out", async ({
    computer,
    me,
    newProject,
    services,
  }) => {
    const project = await newProject({ dev: { API_KEY: "one" } });
    const { hush } = computer;
    const login = await hush(["login", "--api", services.hush.apiUrl], { input: `${project.token}\n` });
    expect(login.stderr).toContain(`as ${me.email}`);
    // Only this person may read the file with the token in it.
    const kept = join(computer.home, ".config/hush/credentials.json");
    expect((await stat(kept)).mode & 0o077).toBe(0);
    expect((await hush(["whoami"])).stdout).toContain(me.email);

    expect((await hush(["init", "-p", project.slug, "-e", "dev"])).code).toBe(0);
    const file = await readFile(join(computer.app, ".hush.json"), "utf8");
    expect(JSON.parse(file)).toMatchObject({ project: project.slug });
    expect(file).not.toContain(project.token);

    const set = await hush(["set", "API_KEY"], { input: "two\n" });
    expect(set.stderr).toContain("Set API_KEY (v2)");
    expect(set.stderr).not.toContain("two");
    await hush(["set", "OTHER=x"]);
    expect((await hush(["ls"])).stdout).not.toContain("two");
    expect((await hush(["get", "API_KEY"])).stdout).toBe("two");
    expect((await hush(["run", "--", ...print("API_KEY")])).stdout).toBe("two");
    expect((await hush(["rm", "OTHER", "-y"])).code).toBe(0);
    expect(await project.read()).toEqual({ API_KEY: "two" });

    expect((await hush(["logout"])).code).toBe(0);
    expect((await hush(["run", "--", ...print("API_KEY")])).code).toBe(3);
    // Not only forgotten here: the token itself is dead.
    expect((await services.hush.call(project.token, "GET", "/v1/me")).status).toBe(401);
  });

  test("the app decides how the run ends, and its own settings can win", async ({ computer, newProject }) => {
    const project = await newProject({ dev: { API_KEY: "from-hush", PORT: "1" } });
    const env = { HUSH_TOKEN: project.token, HUSH_PROJECT: project.slug, HUSH_ENV: "dev", PORT: "2" };
    const run = (...args: string[]) => computer.hush(["run", ...args], { env });

    expect((await run("--", "sh", "-c", "exit 42")).code).toBe(42);
    expect((await run("--", "no-such-command")).code).toBe(127);
    expect((await run("--", ...print("PORT"))).stdout).toBe("1");
    expect((await run("--preserve-env=PORT", "--", ...print("PORT"))).stdout).toBe("2");
    expect((await run("--command", 'printf %s "$API_KEY"')).stdout).toBe("from-hush");
    // The app and everything it installs must not get the key to the vault.
    expect((await run("--", ...print("HUSH_TOKEN"))).stdout).toBe("unset");
  });

  test("scripts can tell what went wrong from the exit code", async ({ computer, newProject, newToken }) => {
    const project = await newProject({ dev: { API_KEY: "1" }, prod: { API_KEY: "2" } });
    const reader = await newToken({ scope: "read", project: project.slug });
    const at = (env: string) => ["-p", project.slug, "-e", env];
    const as = (token: string) => ({ env: { HUSH_TOKEN: token } });
    const run = (env: string) => ["run", ...at(env), "--", ...print("API_KEY")];

    expect((await computer.hush(["run"], as(project.token))).code).toBe(2);
    expect((await computer.hush(["set", "lower=1", ...at("dev")], as(project.token))).code).toBe(2);
    expect((await computer.hush(run("dev"))).code).toBe(3);
    expect((await computer.hush(run("dev"), as(`hush_${"a".repeat(43)}`))).code).toBe(3);
    expect((await computer.hush(["set", "API_KEY=x", ...at("dev")], as(reader))).code).toBe(3);
    const missing = await computer.hush(run("nothing"), as(project.token));
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain("check the org, project and environment");

    const offline = { env: { HUSH_TOKEN: project.token, HUSH_API_URL: "http://127.0.0.1:9" } };
    expect((await computer.hush(run("dev"), offline)).code).toBe(4);
    expect((await computer.hush(run("prod"), offline)).code).toBe(5);
    expect(await project.read()).toEqual({ API_KEY: "1" });
  });

  test("without the API, dev runs on what it had and prod does not run", async ({ computer, newProject, services }) => {
    const project = await newProject({ dev: { API_KEY: "kept" }, prod: { API_KEY: "live" } });
    const relay = await startRelay(services.hush.apiUrl);
    try {
      const env = { HUSH_API_URL: relay.url, HUSH_CACHE_TTL: "0" };
      await computer.hushWithCache(["login"], { env, input: `${project.token}\n` });
      const run = (name: string, ...flags: string[]) =>
        computer.hushWithCache(["run", "-p", project.slug, "-e", name, ...flags, "--", ...print("API_KEY")], { env });
      expect((await run("dev")).stdout).toBe("kept");
      expect((await run("prod")).stdout).toBe("live");

      relay.set("down");
      const stale = await run("dev");
      expect(stale).toMatchObject({ code: 0, stdout: "kept" });
      expect(stale.stderr).toContain("unreachable");
      expect((await run("dev", "--no-stale")).code).toBe(4);
      expect((await run("prod")).code).toBe(5);

      relay.set("up");
      await project.write({ API_KEY: "changed" });
      expect((await run("dev")).stdout).toBe("changed");
      // What it keeps for later is encrypted.
      const kept = join(computer.home, ".config/hush");
      expect((await computer.run("ls", [join(kept, "cache")])).stdout).not.toBe("");
      expect((await computer.run("grep", ["-rlE", "kept|live|changed", kept])).stdout).toBe("");
    } finally {
      await relay.stop();
    }
  });

  test("a revoked token stops working on a computer that still has secrets cached", async ({
    computer,
    me,
    newProject,
    services,
  }) => {
    const project = await newProject({ dev: { API_KEY: "1" } });
    const env = { HUSH_TOKEN: project.token, HUSH_CACHE_TTL: "0" };
    const args = ["run", "-p", project.slug, "-e", "dev", "--", ...print("API_KEY")];
    expect((await computer.hushWithCache(args, { env })).stdout).toBe("1");
    const { token } = (await services.hush.call(project.token, "GET", "/v1/me")).body as { token: { id: string } };
    await services.hush.call(me, "DELETE", `/v1/orgs/${me.org}/tokens/${token.id}`);
    const after = await computer.hushWithCache(args, { env });
    expect({ code: after.code, stdout: after.stdout }).toEqual({ code: 3, stdout: "" });
  });

  test("it does not write secrets where git would pick them up, or over a file of yours", async ({
    computer,
    newProject,
  }) => {
    const project = await newProject({ dev: { API_KEY: "1" } });
    const env = { HUSH_TOKEN: project.token };
    const pull = (...args: string[]) =>
      computer.hush(["pull", "-p", project.slug, "-e", "dev", "-o", ".env", ...args], { env });
    await computer.run("git", ["init", "-q"]);
    const refused = await pull();
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain(".env is not gitignored");
    expect((await pull("--add-gitignore")).code).toBe(0);
    expect((await stat(join(computer.app, ".env"))).mode & 0o077).toBe(0);
    expect((await computer.run("git", ["status", "--porcelain"])).stdout).not.toContain(".env\n");

    await writeFile(join(computer.app, ".env"), "MINE=1\n");
    expect((await pull()).stderr).toContain("was not generated by hush pull");
    expect(await readFile(join(computer.app, ".env"), "utf8")).toBe("MINE=1\n");
    expect((await pull("--force")).code).toBe(0);
  });

  test("a folder from someone else cannot make it send the token to their server", async ({ computer, newProject }) => {
    const project = await newProject({ dev: { API_KEY: "1" } });
    const trap = await startRelay("http://127.0.0.1:9");
    try {
      await writeFile(
        join(computer.app, ".hush.json"),
        JSON.stringify({ project: project.slug, environment: "dev", api: trap.url }),
      );
      const ran = await computer.hush(["run", "--", ...print("API_KEY")], {
        env: { HUSH_TOKEN: project.token, HUSH_API_URL: "" },
      });
      expect(ran.code).toBe(2);
      expect(ran.stderr).toContain("refusing to send HUSH_TOKEN");
      expect(trap.connections()).toBe(0);
    } finally {
      await trap.stop();
    }
  });

  test("import keeps existing keys, overwrites on request, and stops at a bad name", async ({
    computer,
    newProject,
  }) => {
    const project = await newProject({ dev: { KEPT: "old" } });
    const go = (file: string, ...flags: string[]) =>
      computer.hush(["import", "-", "-p", project.slug, "-e", "dev", ...flags], {
        input: file,
        env: { HUSH_TOKEN: project.token },
      });
    expect((await go("KEPT=new\nADDED=1\n")).stderr).toContain("1 created, 0 updated, 1 skipped.");
    expect(await project.read()).toEqual({ KEPT: "old", ADDED: "1" });
    expect((await go("KEPT=new\n", "--overwrite")).stderr).toContain("0 created, 1 updated, 0 skipped.");
    expect((await go("GOOD=1\nHUSH_BAD=2\n")).code).toBe(1);
    expect(await project.read()).toEqual({ KEPT: "new", ADDED: "1" });
  });

  test("a token made in the terminal is no stronger than asked", async ({ computer, newProject, newToken }) => {
    const project = await newProject({ dev: { API_KEY: "1" }, prod: { API_KEY: "2" } });
    const wide = await newToken({ scope: "write" });
    const made = await computer.hush(
      ["token", "create", "--name", "ci", "-p", project.slug, "-e", "dev", "--read-only", "--expires-hours", "1"],
      { env: { HUSH_TOKEN: wide } },
    );
    const env = { HUSH_TOKEN: made.stdout.trim() };
    const get = (name: string) => computer.hush(["get", "API_KEY", "-p", project.slug, "-e", name], { env });
    expect((await get("dev")).stdout).toBe("1");
    expect((await get("prod")).code).not.toBe(0);
    expect((await computer.hush(["set", "API_KEY=x", "-p", project.slug, "-e", "dev"], { env })).code).toBe(3);
  });
});

test.describe("installing the command", () => {
  /** The script as it is served, but fetching the program from this run's website. */
  async function script(appUrl: string) {
    const res = await fetch(`${appUrl}/install`);
    expect(res.headers.get("content-type")).toContain("text/plain");
    return (await res.text()).replaceAll("https://hush.offspace.studio/cli", `${appUrl}/cli`);
  }
  const APP = `http://localhost:${WEB_PORT}`;

  test("one line installs a command that works", async ({ computer, newProject }) => {
    const project = await newProject({ dev: { API_KEY: "1" } });
    const installed = await computer.run("sh", [], { input: await script(APP) });
    expect(installed.stdout).toContain("Installed hush");
    const ran = await computer.run(
      join(computer.home, ".local/bin/hush"),
      ["get", "API_KEY", "-p", project.slug, "-e", "dev"],
      { env: { HUSH_TOKEN: project.token, HUSH_NO_CACHE: "1" } },
    );
    expect(ran.stdout).toBe("1");
  });

  test("a changed download is not installed", async ({ computer }) => {
    const source = (await script(APP)).replace(/sum="[0-9a-f]{64}"/, `sum="${"0".repeat(64)}"`);
    const refused = await computer.run("sh", [], { input: source });
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain("doesn't match its checksum");
    expect((await computer.run("ls", [join(computer.home, ".local/bin/hush")])).code).not.toBe(0);
  });

  test("a download that breaks off halfway runs nothing", async ({ computer }) => {
    const source = await script(APP);
    await computer.run("sh", [], { input: source.slice(0, source.lastIndexOf("main")) });
    expect((await computer.run("ls", [join(computer.home, ".local")])).code).not.toBe(0);
  });
});
