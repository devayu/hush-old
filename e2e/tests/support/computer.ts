import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const REPO = resolve(import.meta.dirname, "../../..");
/** What people install: the file the website hands out. */
const SHIPPED = join(REPO, "apps/web/public/cli/hush.cjs");
/** Same program, before it is packed. Only this one can keep its cache key in a file instead of the OS keychain. */
const SOURCE = join(REPO, "apps/cli/src/index.ts");
const exec = promisify(execFile);

type Ran = { code: number; stdout: string; stderr: string };
type RunOptions = { input?: string; cwd?: string; env?: Record<string, string> };

/** Someone's computer: an empty home folder and the hush command in it. */
export async function newComputer(apiUrl: string) {
  const home = await mkdtemp(join(tmpdir(), "hush-computer-"));
  const app = join(home, "app");
  await mkdir(app);

  async function run(cmd: string, args: string[], { input = "", cwd = app, env = {} }: RunOptions = {}): Promise<Ran> {
    const done = exec(cmd, args, {
      cwd,
      env: { PATH: process.env.PATH ?? "", HOME: home, HUSH_API_URL: apiUrl, HUSH_NO_BROWSER: "1", ...env },
      timeout: 25_000,
    });
    done.child.stdin?.on("error", () => {});
    done.child.stdin?.end(input);
    try {
      return { code: 0, ...(await done) };
    } catch (e) {
      const { code, stdout, stderr } = e as Ran;
      return { code, stdout, stderr };
    }
  }

  /** A command that waits for the person. `said` settles once it has printed what `pattern` looks for. */
  function start(cmd: string, args: string[], env: Record<string, string>) {
    const child = execFile(cmd, args, {
      cwd: app,
      env: { PATH: process.env.PATH ?? "", HOME: home, HUSH_API_URL: apiUrl, HUSH_NO_BROWSER: "1", ...env },
      timeout: 60_000,
    });
    child.stdin?.end();
    let output = "";
    const done = new Promise<{ code: number | null; output: string }>((resolve) =>
      child.on("close", (code) => resolve({ code, output })),
    );
    const said = (pattern: RegExp) =>
      new Promise<string>((resolve, reject) => {
        const look = () => {
          const found = output.match(pattern)?.[1];
          if (found) resolve(found);
        };
        child.stderr?.on("data", look);
        void done.then(() => reject(new Error(`ended without ${pattern}: ${output}`)));
        look();
      });
    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding("utf8");
      stream?.prependListener("data", (text: string) => {
        output += text;
      });
    }
    return { said, done };
  }

  const keychain = { NODE_ENV: "test", HUSH_TEST_KEYCHAIN_FILE: join(home, "keychain.json") };

  return {
    home,
    /** The folder commands run in. */
    app,
    run,
    hush: (args: string[], options: RunOptions = {}) =>
      run("node", [SHIPPED, ...args], { ...options, env: { HUSH_NO_CACHE: "1", ...options.env } }),
    /** With a working keychain, so it keeps secrets for when the API is gone. */
    hushWithCache: (args: string[], options: RunOptions = {}) =>
      run("bun", [SOURCE, ...args], {
        ...options,
        env: { ...keychain, ...options.env },
      }),
    /** `hush login`, waiting for an answer in the browser. */
    login: () => start("bun", [SOURCE, "login"], keychain),
    remove: () => rm(home, { recursive: true, force: true }),
  };
}

export type Computer = Awaited<ReturnType<typeof newComputer>>;
