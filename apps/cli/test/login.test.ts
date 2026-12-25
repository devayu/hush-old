import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CliLoginStarted, cliLoginContext, sealValue } from "@hush/shared";
import { credentialsPath } from "../src/config";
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

function computer(extra: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hush-login-"));
  temps.push(dir);
  const keychain = join(dir, "keychain.json");
  const env = { HOME: dir, HUSH_CONFIG_DIR: dir, HUSH_TEST_KEYCHAIN_FILE: keychain, HUSH_API_URL: url, ...extra };
  return {
    dir,
    hush: (args: string[], stdin?: string) => execCli(args, { cwd: dir, env, stdin }),
    credentials: () => readFileSync(credentialsPath({ HUSH_CONFIG_DIR: dir }), "utf8"),
    keychain: () => JSON.parse(readFileSync(keychain, "utf8")) as Record<string, string>,
    /** Runs `hush login` and answers the request it opens while it waits. */
    async login(answer: (id: string, code: string) => Promise<unknown>) {
      const proc = Bun.spawn([...HUSH, "login"], {
        cwd: dir,
        env: { PATH: process.env.PATH ?? "", NODE_ENV: "test", HUSH_NO_BROWSER: "1", ...env },
        stdin: "ignore",
        stdout: "ignore",
        stderr: "pipe",
      });
      let stderr = "";
      let answered: Promise<unknown> | undefined;
      const text = new TextDecoder();
      for await (const chunk of proc.stderr) {
        stderr += text.decode(chunk, { stream: true });
        const id = /\/connect\?request=(\S+)/.exec(stderr)?.[1];
        const code = /code: ([A-Z]{4}-[A-Z]{4})/.exec(stderr)?.[1];
        if (id && code) answered ??= answer(id, code);
      }
      await answered;
      return { stderr, exitCode: await proc.exited };
    },
  };
}

const approve = (id: string) =>
  api
    .browser(t, me.cookie)
    .post(`/v1/orgs/${me.orgSlug}/cli-logins/${id}/approve`, { scope: "write", password: api.TEST_PASSWORD });

test("signs in through the browser, keeps the token out of files, and drops the sign-in before it", async () => {
  const pc = computer();
  const first = await pc.login(approve);
  expect(first.stderr).toContain("Logged in to");
  expect(first.exitCode).toBe(0);
  expect(first.stderr).not.toContain("hush_");
  expect(pc.credentials()).not.toContain("hush_");
  const [token = ""] = Object.values(pc.keychain());
  expect(token).toStartWith("hush_");
  expect((await pc.hush(["whoami"])).stdout).toContain("me@x.dev");

  // A program that finds this sign-in can't use it to make itself a token that lasts longer.
  const minted = await pc.hush(["token", "create", "--name", "sneaky"]);
  expect(minted.exitCode).toBe(3);
  expect(minted.stderr).toContain("can't create tokens");

  expect((await pc.login(approve)).exitCode).toBe(0);
  expect(Object.values(pc.keychain())).not.toContain(token);
  expect((await execCli(["whoami"], { cwd: pc.dir, env: { HUSH_API_URL: url, HUSH_TOKEN: token } })).exitCode).toBe(3);

  expect((await pc.hush(["logout"])).exitCode).toBe(0);
  expect(pc.keychain()).toEqual({});
  expect((await pc.hush(["whoami"])).exitCode).toBe(3);
}, 30_000);

test("a refused sign-in leaves nothing behind", async () => {
  const pc = computer();
  const res = await pc.login((id) => api.browser(t, me.cookie).post(`/v1/cli-logins/${id}/deny`, {}));
  expect(res.exitCode).toBe(3);
  expect(res.stderr).toContain("you refused this sign-in");
  expect((await pc.hush(["whoami"])).exitCode).toBe(3);
}, 15_000);

test("a token still works, and falls back to a private file without a keychain", async () => {
  const pc = computer({ HUSH_TEST_KEYCHAIN_FILE: "" });
  const res = await pc.hush(["login"], `${me.token}\n`);
  expect(res.exitCode).toBe(0);
  expect(res.stderr).toContain("no system keychain here");
  expect(pc.credentials()).toContain(me.token);
  expect((await pc.hush(["whoami"])).exitCode).toBe(0);
  expect((await pc.hush(["login", "--token"])).exitCode).toBe(2);
});

test("says what to do when the keychain lost the sign-in", async () => {
  const pc = computer();
  expect((await pc.hush(["login"], me.token)).exitCode).toBe(0);
  writeFileSync(join(pc.dir, "keychain.json"), "{}");
  const res = await pc.hush(["whoami"]);
  expect(res.exitCode).toBe(3);
  expect(res.stderr).toContain("couldn't read your sign-in from the system keychain");
});

test("a server can't open other programs or slip a command into the keychain tool", async () => {
  let page = "file:///Applications/Calculator.app";
  let key = "";
  const evil = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      if (new URL(req.url).pathname === "/cli-login") {
        key = ((await req.json()) as { publicKey: string }).publicKey;
        const body: CliLoginStarted = {
          id: "x",
          secret: "s",
          code: "BCDF-GHJK",
          url: page,
          expiresInSeconds: 5,
          pollSeconds: 0,
        };
        return Response.json(body);
      }
      const grant = { token: "hush_a\ndelete-keychain", tokenId: "t", orgSlug: "o", email: "e" };
      return Response.json({
        status: "approved",
        sealed: await sealValue(JSON.stringify(grant), key, cliLoginContext("x"), "login"),
      });
    },
  });
  try {
    const pc = computer({ HUSH_API_URL: `http://127.0.0.1:${evil.port}` });
    const opened = await pc.hush(["login"]);
    expect(opened.exitCode).toBe(2);
    expect(opened.stderr).not.toContain("Calculator");
    page = "http://localhost:3000/connect?request=x";
    const slipped = await pc.hush(["login"]);
    expect(slipped.exitCode).toBe(1);
    expect(slipped.stderr).toContain("did not answer with a hush token");
    expect(() => pc.keychain()).toThrow();
  } finally {
    evil.stop(true);
  }
});

test("an API without browser sign-in, or a server only .hush.json names, asks for something explicit", async () => {
  const old = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () =>
      Response.json({ error: { code: "not_found", message: "Not found.", requestId: "r" } }, { status: 404 }),
  });
  try {
    const oldUrl = `http://127.0.0.1:${old.port}`;
    const res = await computer({ HUSH_API_URL: oldUrl }).hush(["login"]);
    expect(res.exitCode).toBe(2);
    expect(res.stderr).toContain("pipe an API token");

    const pc = computer({ HUSH_API_URL: "" });
    writeFileSync(join(pc.dir, ".hush.json"), JSON.stringify({ api: oldUrl }));
    const named = await pc.hush(["login"]);
    expect(named.exitCode).toBe(2);
    expect(named.stderr).toContain("is only named by .hush.json");
  } finally {
    old.stop(true);
  }
});

test("says so while it waits for a token on a pipe that nobody closes", async () => {
  const pc = computer();
  const proc = Bun.spawn([...HUSH, "login"], {
    cwd: pc.dir,
    env: { PATH: process.env.PATH ?? "", NODE_ENV: "test", HUSH_NO_BROWSER: "1", HOME: pc.dir, HUSH_API_URL: url },
    stdin: "pipe",
    stdout: "ignore",
    stderr: "pipe",
  });
  const { value } = await proc.stderr.getReader().read();
  proc.kill();
  expect(new TextDecoder().decode(value)).toContain("waiting for a token on stdin");
});
