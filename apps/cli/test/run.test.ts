import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PROJECT_FILE } from "../src/config";
import { CLI, execCli, type MockApiServer, startMockApi } from "./helpers";

describe("CLI run (D4) and commands (D3)", () => {
  let api: MockApiServer;
  let rootDir = "";

  beforeAll(() => {
    api = startMockApi();
    api.setSecret("demo", "dev", "HELLO", "world-secret-val");
    api.setSecret("demo", "dev", "PORT", "9000");
    api.setSecret("demo", "dev", "KEEP_ME", "from-quickie");
    api.setSecret("demo", "prod", "HELLO", "prod-secret");
    rootDir = mkdtempSync(join(tmpdir(), "quickie-run-test-"));
  });

  afterAll(() => {
    api.stop();
    rmSync(rootDir, { recursive: true, force: true });
  });

  function freshDir(): string {
    return mkdtempSync(join(rootDir, "case-"));
  }

  function baseEnv(cfgDir: string, extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
    return {
      HOME: cfgDir,
      QUICKIE_CONFIG_DIR: cfgDir,
      QUICKIE_API_URL: api.url,
      QUICKIE_TOKEN: api.token,
      ...extra,
    };
  }

  test("quickie values override shell env and stderr names overridden keys only (no values)", async () => {
    const dir = freshDir();
    const r = await execCli(
      [
        "run",
        "-p",
        "demo",
        "-e",
        "dev",
        "--",
        "bun",
        "-e",
        "process.stdout.write([process.env.HELLO, process.env.PORT].join('|'))",
      ],
      { cwd: dir, env: baseEnv(dir, { HELLO: "shell-val", PORT: "3000" }) },
    );
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toBe("world-secret-val|9000");
    expect(r.stderr).toContain("overriding HELLO, PORT from shell");
    expect(r.stderr).not.toContain("world-secret-val");
    expect(r.stderr).not.toContain("shell-val");
  });

  test("--preserve-env keeps all existing shell vars; --preserve-env=K1,K2 keeps only listed keys", async () => {
    const dir = freshDir();

    // --preserve-env keeps all existing vars, still injects missing ones
    const all = await execCli(
      [
        "run",
        "-p",
        "demo",
        "-e",
        "dev",
        "--preserve-env",
        "--",
        "bun",
        "-e",
        "process.stdout.write([process.env.HELLO, process.env.PORT, process.env.KEEP_ME].join('|'))",
      ],
      { cwd: dir, env: baseEnv(dir, { HELLO: "shell-hello", PORT: "3000" }) },
    );
    expect(all.exitCode).toBe(0);
    expect(all.stdout).toBe("shell-hello|3000|from-quickie");
    expect(all.stderr).not.toContain("overriding");

    // --preserve-env=PORT,KEEP_ME preserves PORT and KEEP_ME, overrides HELLO
    const partial = await execCli(
      [
        "run",
        "-p",
        "demo",
        "-e",
        "dev",
        "--preserve-env=PORT,KEEP_ME",
        "--",
        "bun",
        "-e",
        "process.stdout.write([process.env.HELLO, process.env.PORT, process.env.KEEP_ME].join('|'))",
      ],
      { cwd: dir, env: baseEnv(dir, { HELLO: "shell-hello", PORT: "3000", KEEP_ME: "shell-keep" }) },
    );
    expect(partial.exitCode).toBe(0);
    expect(partial.stdout).toBe("world-secret-val|3000|shell-keep");
    expect(partial.stderr).toContain("overriding HELLO from shell");
    expect(partial.stderr).not.toContain("PORT");
    expect(partial.stderr).not.toContain("KEEP_ME");
  });

  test("QUICKIE_TOKEN is stripped from child env; --command runs via sh -c", async () => {
    const dir = freshDir();
    const shCmd = `printf "%s|%s" "$${"{QUICKIE_TOKEN:-absent}"}" "$HELLO"`;
    const r = await execCli(["run", "-p", "demo", "-e", "dev", "--command", shCmd], { cwd: dir, env: baseEnv(dir) });
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toBe("absent|world-secret-val");
  });

  test("required keys in .quickie.json missing -> exit 1; empty environment warns and continues", async () => {
    const dir = freshDir();
    writeFileSync(
      join(dir, PROJECT_FILE),
      JSON.stringify({
        api: api.url,
        org: api.orgSlug,
        project: "demo",
        environment: "dev",
        required: ["HELLO", "MISSING_KEY"],
      }),
    );
    const reqFail = await execCli(["run", "--", "true"], { cwd: dir, env: baseEnv(dir) });
    expect(reqFail.exitCode).toBe(1);
    expect(reqFail.stderr).toContain("MISSING_KEY");

    // Empty staging env -> warning on stderr, continues and exits 0
    const emptyRes = await execCli(
      ["run", "-p", "demo", "-e", "staging", "--", "bun", "-e", "process.stdout.write('ok')"],
      {
        cwd: freshDir(),
        env: baseEnv(dir),
      },
    );
    expect(emptyRes.exitCode).toBe(0);
    expect(emptyRes.stdout).toBe("ok");
    expect(emptyRes.stderr).toContain("has no secrets");
  });

  test("child exit 42 -> 42; unknown command -> 127; API down with --no-cache -> exit 4 (prod -> 5)", async () => {
    const dir = freshDir();
    const code42 = await execCli(["run", "-p", "demo", "-e", "dev", "--", "bun", "-e", "process.exit(42)"], {
      cwd: dir,
      env: baseEnv(dir),
    });
    expect(code42.exitCode).toBe(42);

    const notFound = await execCli(["run", "-p", "demo", "-e", "dev", "--", "definitely-not-a-real-binary-xyz"], {
      cwd: dir,
      env: baseEnv(dir),
    });
    expect(notFound.exitCode).toBe(127);

    const downDev = await execCli(["run", "-p", "demo", "-e", "dev", "--org", "me", "--no-cache", "--", "true"], {
      cwd: dir,
      env: baseEnv(dir, { QUICKIE_API_URL: "http://127.0.0.1:1" }),
    });
    expect(downDev.exitCode).toBe(4);

    const downProd = await execCli(["run", "-p", "demo", "-e", "prod", "--org", "me", "--no-cache", "--", "true"], {
      cwd: dir,
      env: baseEnv(dir, { QUICKIE_API_URL: "http://127.0.0.1:1" }),
    });
    expect(downProd.exitCode).toBe(5);
  });

  test("SIGTERM to quickie reaches child and exit code is 143", async () => {
    const dir = freshDir();
    const readyFile = join(dir, "child-ready");
    const sigFile = join(dir, "child-got-term");

    const script = [
      'const fs = require("node:fs");',
      `process.on("SIGTERM", () => { fs.writeFileSync(${JSON.stringify(sigFile)}, "yes"); process.kill(process.pid, "SIGTERM"); });`,
      // Remove handler before re-sending so default SIGTERM termination kills child with signal SIGTERM
      `process.removeAllListeners("SIGTERM");`,
      `process.on("SIGTERM", () => { fs.writeFileSync(${JSON.stringify(sigFile)}, "yes"); process.removeAllListeners("SIGTERM"); process.kill(process.pid, "SIGTERM"); });`,
      `fs.writeFileSync(${JSON.stringify(readyFile)}, "ready");`,
      "setInterval(() => {}, 1000);",
    ].join("\n");

    const proc = Bun.spawn(["bun", CLI, "run", "-p", "demo", "-e", "dev", "--", "bun", "-e", script], {
      cwd: dir,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: dir,
        NODE_ENV: "test",
        QUICKIE_CONFIG_DIR: dir,
        QUICKIE_API_URL: api.url,
        QUICKIE_TOKEN: api.token,
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    // Wait until child has started and installed its SIGTERM handler
    const deadline = Date.now() + 5_000;
    while (!existsSync(readyFile) && Date.now() < deadline) {
      await Bun.sleep(20);
    }
    expect(existsSync(readyFile)).toBe(true);

    proc.kill("SIGTERM");
    const exitCode = await proc.exited;
    expect(exitCode).toBe(143);
    expect(existsSync(sigFile)).toBe(true);
  });

  test("SIGINT to quickie (non-TTY) reaches child and exit code is 130", async () => {
    const dir = freshDir();
    const readyFile = join(dir, "child-int-ready");
    const sigFile = join(dir, "child-got-int");

    const script = [
      'const fs = require("node:fs");',
      `process.on("SIGINT", () => { fs.writeFileSync(${JSON.stringify(sigFile)}, "yes"); process.removeAllListeners("SIGINT"); process.kill(process.pid, "SIGINT"); });`,
      `fs.writeFileSync(${JSON.stringify(readyFile)}, "ready");`,
      "setInterval(() => {}, 1000);",
    ].join("\n");

    const proc = Bun.spawn(["bun", CLI, "run", "-p", "demo", "-e", "dev", "--", "bun", "-e", script], {
      cwd: dir,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: dir,
        NODE_ENV: "test",
        QUICKIE_CONFIG_DIR: dir,
        QUICKIE_API_URL: api.url,
        QUICKIE_TOKEN: api.token,
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    const deadline = Date.now() + 5_000;
    while (!existsSync(readyFile) && Date.now() < deadline) {
      await Bun.sleep(20);
    }
    expect(existsSync(readyFile)).toBe(true);

    proc.kill("SIGINT");
    const exitCode = await proc.exited;
    expect(exitCode).toBe(130);
    expect(existsSync(sigFile)).toBe(true);
  });

  test("commands: whoami, init (interactive picker), ls, get, set, rm, import, token create|ls|revoke", async () => {
    const dir = freshDir();
    const env = baseEnv(dir);

    // whoami --json
    const who = await execCli(["whoami", "--json", "-p", "demo", "-e", "dev"], { cwd: dir, env });
    expect(who.exitCode).toBe(0);
    const whoJson = JSON.parse(who.stdout) as {
      user: { email: string };
      org: string;
      project: string;
      environment: string;
    };
    expect(whoJson.user.email).toBe("me@x.dev");
    expect(whoJson.org).toBe("me");
    expect(whoJson.project).toBe("demo");
    expect(whoJson.environment).toBe("dev");

    // init without -p -> interactive picker via stdin
    const initDir = freshDir();
    const initRes = await execCli(["init"], { cwd: initDir, env, stdin: "1\n" });
    expect(initRes.exitCode).toBe(0);
    expect(initRes.stderr).toContain("1) demo (Demo App)");
    const pf = JSON.parse(readFileSync(join(initDir, PROJECT_FILE), "utf8")) as {
      project: string;
      environment: string;
    };
    expect(pf).toMatchObject({ project: "demo", environment: "dev" });

    // init refuses overwrite without --force
    const initAgain = await execCli(["init", "-p", "demo", "-e", "staging"], { cwd: initDir, env });
    expect(initAgain.exitCode).toBe(2);

    // init rejects nonexistent env
    const initBadEnv = await execCli(["init", "-p", "demo", "-e", "nonexistent", "--force"], { cwd: initDir, env });
    expect(initBadEnv.exitCode).toBe(1);

    // set KEY via stdin (strips one trailing newline) and masks output
    const setStdin = await execCli(["set", "NEW_SECRET", "-p", "demo", "-e", "dev"], {
      cwd: dir,
      env,
      stdin: "sk-abcdefgh1234567890\n",
    });
    expect(setStdin.exitCode).toBe(0);
    expect(setStdin.stderr).toContain("Set NEW_SECRET (v1) = sk-a...(21)");
    expect(setStdin.stderr).not.toContain("sk-abcdefgh1234567890");

    // set KEY=VALUE warns about shell history & ps
    const setInline = await execCli(["set", "SHORT_SECRET=abc", "-p", "demo", "-e", "dev"], { cwd: dir, env });
    expect(setInline.exitCode).toBe(0);
    expect(setInline.stderr).toContain("shell history");
    expect(setInline.stderr).toContain("Set SHORT_SECRET (v1) = ****(3)");

    // get KEY (non-TTY -> no trailing newline)
    const got = await execCli(["get", "NEW_SECRET", "-p", "demo", "-e", "dev"], { cwd: dir, env });
    expect(got.exitCode).toBe(0);
    expect(got.stdout).toBe("sk-abcdefgh1234567890");

    // ls (no values) and ls --reveal
    const listed = await execCli(["ls", "-p", "demo", "-e", "dev"], { cwd: dir, env });
    expect(listed.exitCode).toBe(0);
    expect(listed.stdout).toContain("NEW_SECRET");
    expect(listed.stdout).not.toContain("sk-abcdefgh1234567890");

    const revealed = await execCli(["ls", "--reveal", "-p", "demo", "-e", "dev"], { cwd: dir, env });
    expect(revealed.exitCode).toBe(0);
    expect(revealed.stdout).toContain("NEW_SECRET=sk-abcdefgh1234567890");

    // import without --overwrite skips existing; with --overwrite updates
    const dotenvFile = join(dir, "in.env");
    writeFileSync(dotenvFile, 'NEW_SECRET="updated"\nIMPORTED_KEY="from-import"\n');
    const imp1 = await execCli(["import", dotenvFile, "-p", "demo", "-e", "dev"], { cwd: dir, env });
    expect(imp1.exitCode).toBe(0);
    expect(imp1.stderr).toContain("1 created, 0 updated, 1 skipped");
    expect((await execCli(["get", "NEW_SECRET", "-p", "demo", "-e", "dev"], { cwd: dir, env })).stdout).toBe(
      "sk-abcdefgh1234567890",
    );

    const imp2 = await execCli(["import", dotenvFile, "--overwrite", "-p", "demo", "-e", "dev"], { cwd: dir, env });
    expect(imp2.exitCode).toBe(0);
    expect(imp2.stderr).toContain("0 created, 2 updated, 0 skipped");
    expect((await execCli(["get", "NEW_SECRET", "-p", "demo", "-e", "dev"], { cwd: dir, env })).stdout).toBe("updated");

    // rm KEY -y
    const rmRes = await execCli(["rm", "IMPORTED_KEY", "-y", "-p", "demo", "-e", "dev"], { cwd: dir, env });
    expect(rmRes.exitCode).toBe(0);
    expect((await execCli(["get", "IMPORTED_KEY", "-p", "demo", "-e", "dev"], { cwd: dir, env })).exitCode).toBe(1);

    // token create prints ONLY token on stdout, metadata on stderr
    const created = await execCli(
      ["token", "create", "--name", "ci-ro", "-p", "demo", "-e", "dev", "--read-only", "--expires-days", "30"],
      { cwd: dir, env },
    );
    expect(created.exitCode).toBe(0);
    const newTok = created.stdout.trim();
    expect(newTok.startsWith("qkt_")).toBe(true);
    expect(created.stdout).toBe(`${newTok}\n`);
    expect(created.stderr).toContain("ci-ro");
    expect(created.stderr).toContain("scope=read");

    // token ls --json
    const tokList = await execCli(["token", "ls", "--json"], { cwd: dir, env });
    expect(tokList.exitCode).toBe(0);
    const parsedTokens = JSON.parse(tokList.stdout) as { tokens: { id: string; name: string }[] };
    const createdMeta = parsedTokens.tokens.find((t) => t.name === "ci-ro");
    expect(createdMeta).toBeDefined();

    // token revoke ID
    const rev = await execCli(["token", "revoke", createdMeta?.id ?? ""], { cwd: dir, env });
    expect(rev.exitCode).toBe(0);
    expect(api.revokedTokenIds).toContain(createdMeta?.id ?? "");
  });
});
