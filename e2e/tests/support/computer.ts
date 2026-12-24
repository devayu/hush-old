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

export type Ran = { code: number; stdout: string; stderr: string };
type RunOptions = { input?: string; cwd?: string; env?: Record<string, string> };

/** Someone's computer: an empty home folder and the hush command in it. */
export async function newComputer(apiUrl: string) {
  const home = await mkdtemp(join(tmpdir(), "hush-computer-"));
  const app = join(home, "app");
  await mkdir(app);

  async function run(cmd: string, args: string[], { input = "", cwd = app, env = {} }: RunOptions = {}): Promise<Ran> {
    const done = exec(cmd, args, {
      cwd,
      env: { PATH: process.env.PATH ?? "", HOME: home, HUSH_API_URL: apiUrl, ...env },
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
        env: { NODE_ENV: "test", HUSH_TEST_KEYCHAIN_FILE: join(home, "keychain.json"), ...options.env },
      }),
    remove: () => rm(home, { recursive: true, force: true }),
  };
}

export type Computer = Awaited<ReturnType<typeof newComputer>>;
