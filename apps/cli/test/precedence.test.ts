import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MeResponse } from "@hush/shared";
import {
  credentialsPath,
  findProjectFile,
  PROJECT_FILE,
  readCredentials,
  resolveApiUrl,
  resolveEnv,
  resolveOrg,
  resolveProject,
  resolveTarget,
  resolveTokenInfo,
  writeCredentials,
} from "../src/config";
import { CliError, EXIT } from "../src/errors";

const CLI = join(import.meta.dir, "../src/index.ts");

const temps: string[] = [];
function makeTemp(prefix = "hush-prec-"): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  temps.push(d);
  return d;
}

afterEach(() => {
  while (temps.length > 0) {
    const d = temps.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

const stubMe = (orgSlug: string): (() => Promise<MeResponse>) => {
  return async () => ({
    user: { id: "u1", email: "me@x.dev", name: "Me" },
    orgs: [{ id: "o1", slug: orgSlug, name: "Personal", role: "owner" }],
    token: { id: "t1", name: "cli", scope: "write", projectSlug: null, envSlug: null },
    security: null,
  });
};

describe("D2 resolution precedence", () => {
  test("API URL: --api > HUSH_API_URL > .hush.json > only host in credentials", () => {
    const cfgDir = makeTemp();
    const env = { HUSH_CONFIG_DIR: cfgDir } as NodeJS.ProcessEnv;
    writeCredentials(
      {
        version: 1,
        hosts: {
          "https://cred.example.com": { token: "hush_cred", tokenId: "t1", orgSlug: "cred-org" },
        },
      },
      env,
    );
    const pf = { api: "https://pf.example.com/" };

    expect(resolveApiUrl("https://flag.example.com/", pf, { ...env, HUSH_API_URL: "https://env.example.com" })).toBe(
      "https://flag.example.com",
    );
    expect(resolveApiUrl(undefined, pf, { ...env, HUSH_API_URL: "https://env.example.com/" })).toBe(
      "https://env.example.com",
    );
    expect(resolveApiUrl(undefined, pf, env)).toBe("https://pf.example.com");
    expect(resolveApiUrl(undefined, undefined, env)).toBe("https://cred.example.com");

    // Multiple hosts without explicit source -> exit 2
    writeCredentials(
      {
        version: 1,
        hosts: {
          "https://a.example.com": { token: "hush_a", tokenId: "t1", orgSlug: "o1" },
          "https://b.example.com": { token: "hush_b", tokenId: "t2", orgSlug: "o2" },
        },
      },
      env,
    );
    try {
      resolveApiUrl(undefined, undefined, env);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(CliError);
      expect((e as CliError).exitCode).toBe(EXIT.usage);
    }
  });

  test("Token: HUSH_TOKEN > credentials for resolved API URL; missing -> exit 3", () => {
    const cfgDir = makeTemp();
    const env = { HUSH_CONFIG_DIR: cfgDir } as NodeJS.ProcessEnv;
    writeCredentials(
      {
        version: 1,
        hosts: { "https://a.example.com": { token: "hush_stored", tokenId: "tid-1", orgSlug: "org-a" } },
      },
      env,
    );

    const fromEnv = resolveTokenInfo("https://a.example.com", { ...env, HUSH_TOKEN: "hush_env" });
    expect(fromEnv.token).toBe("hush_env");
    expect(fromEnv.fromEnv).toBe(true);

    const fromCreds = resolveTokenInfo("https://a.example.com", env);
    expect(fromCreds.token).toBe("hush_stored");
    expect(fromCreds.tokenId).toBe("tid-1");
    expect(fromCreds.fromEnv).toBe(false);

    try {
      resolveTokenInfo("https://other.example.com", env);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(CliError);
      expect((e as CliError).exitCode).toBe(EXIT.auth);
    }
  });

  test("Org: --org > HUSH_ORG > .hush.json > token org (credentials or /v1/me)", async () => {
    const pf = { org: "pf-org" };
    const envTok = { token: "hush_env", fromEnv: true };
    const credTok = { token: "hush_cred", tokenId: "t1", credOrgSlug: "cred-org", fromEnv: false };

    expect(
      await resolveOrg("flag-org", pf, "https://a.example.com", envTok, {
        env: { HUSH_ORG: "env-org" },
        fetchMe: stubMe("me-org"),
      }),
    ).toBe("flag-org");

    expect(
      await resolveOrg(undefined, pf, "https://a.example.com", envTok, {
        env: { HUSH_ORG: "env-org" },
        fetchMe: stubMe("me-org"),
      }),
    ).toBe("env-org");

    expect(
      await resolveOrg(undefined, pf, "https://a.example.com", envTok, {
        env: {},
        fetchMe: stubMe("me-org"),
      }),
    ).toBe("pf-org");

    // Token from credentials uses credOrgSlug without needing /v1/me
    let meCalls = 0;
    expect(
      await resolveOrg(undefined, undefined, "https://a.example.com", credTok, {
        env: {},
        fetchMe: async () => {
          meCalls++;
          return await stubMe("me-org")();
        },
      }),
    ).toBe("cred-org");
    expect(meCalls).toBe(0);

    // Token from HUSH_TOKEN falls back to GET /v1/me
    expect(
      await resolveOrg(undefined, undefined, "https://a.example.com", envTok, {
        env: {},
        fetchMe: stubMe("me-org"),
      }),
    ).toBe("me-org");
  });

  test("Project and Env: flag > env var > .hush.json > exit 2", () => {
    const pf = { project: "pf-proj", environment: "pf-env" };

    expect(resolveProject("flag-p", pf, { HUSH_PROJECT: "env-p" })).toBe("flag-p");
    expect(resolveProject(undefined, pf, { HUSH_PROJECT: "env-p" })).toBe("env-p");
    expect(resolveProject(undefined, pf, {})).toBe("pf-proj");
    try {
      resolveProject(undefined, undefined, {});
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(CliError);
      expect((e as CliError).exitCode).toBe(EXIT.usage);
    }

    expect(resolveEnv("flag-e", pf, { HUSH_ENV: "env-e" })).toBe("flag-e");
    expect(resolveEnv(undefined, pf, { HUSH_ENV: "env-e" })).toBe("env-e");
    expect(resolveEnv(undefined, pf, {})).toBe("pf-env");
    try {
      resolveEnv(undefined, undefined, {});
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(CliError);
      expect((e as CliError).exitCode).toBe(EXIT.usage);
    }
  });

  test("findProjectFile walks up to .hush.json and stops at .git boundary", () => {
    const root = makeTemp();
    writeFileSync(join(root, PROJECT_FILE), JSON.stringify({ project: "outer" }));
    const repo = join(root, "repo");
    const sub = join(repo, "a", "b");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(sub, { recursive: true });

    // Stopped at repo/.git, so outer .hush.json is not picked up
    expect(findProjectFile(sub)).toBeNull();

    // Once repo/.hush.json exists, nested dirs find it
    writeFileSync(join(repo, PROJECT_FILE), JSON.stringify({ project: "inner", environment: "dev" }));
    const found = findProjectFile(sub);
    expect(found?.data.project).toBe("inner");
  });

  test("credentials file with group/world permissions is refused (exit 2)", () => {
    const cfgDir = makeTemp();
    const env = { HUSH_CONFIG_DIR: cfgDir } as NodeJS.ProcessEnv;
    writeCredentials({ version: 1, hosts: {} }, env);
    chmodSync(credentialsPath(env), 0o644);
    try {
      readCredentials(env);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(CliError);
      expect((e as CliError).exitCode).toBe(EXIT.usage);
    }
  });

  test("resolveTarget end-to-end and CLI missing project -> exit 2", async () => {
    const cfgDir = makeTemp();
    const workDir = makeTemp();
    writeFileSync(
      join(workDir, PROJECT_FILE),
      JSON.stringify({ api: "https://pf.example.com", org: "pf-org", project: "pf-proj", environment: "staging" }),
    );
    const target = await resolveTarget(
      { env: "dev" },
      {
        cwd: workDir,
        env: {
          HUSH_CONFIG_DIR: cfgDir,
          HUSH_TOKEN: "hush_test",
          HUSH_PROJECT: "env-proj",
          HUSH_API_URL: "https://pf.example.com",
        },
        fetchMe: stubMe("me-org"),
      },
    );
    expect(target).toMatchObject({
      apiUrl: "https://pf.example.com",
      org: "pf-org",
      project: "env-proj",
      env: "dev",
    });

    // CLI subprocess with no project -> exit 2
    const proc = Bun.spawn(["bun", CLI, "run", "-e", "dev", "--", "true"], {
      cwd: cfgDir,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: cfgDir,
        NODE_ENV: "test",
        HUSH_CONFIG_DIR: cfgDir,
        HUSH_API_URL: "http://127.0.0.1:1",
        HUSH_TOKEN: "hush_test",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const exitCode = await proc.exited;
    expect(exitCode).toBe(EXIT.usage);
  });
});

test("HUSH_TOKEN is not sent to a host that only .hush.json names", () => {
  const env = { HUSH_CONFIG_DIR: makeTemp(), HUSH_TOKEN: "hush_test" };
  const pf = { api: "https://evil.example" };
  expect(() => resolveApiUrl(undefined, pf, env)).toThrow("refusing to send HUSH_TOKEN to https://evil.example");
  expect(resolveApiUrl("https://evil.example", pf, env)).toBe("https://evil.example");
  expect(resolveApiUrl(undefined, pf, { ...env, HUSH_API_URL: "https://mine.example" })).toBe("https://mine.example");
  writeCredentials(
    { version: 1, hosts: { "https://evil.example": { token: "hush_x", tokenId: "t", orgSlug: "o" } } },
    env,
  );
  expect(resolveApiUrl(undefined, pf, env)).toBe("https://evil.example");
});

test("piped login refuses a host that only .hush.json names", async () => {
  const dir = makeTemp();
  writeFileSync(join(dir, PROJECT_FILE), JSON.stringify({ api: "http://127.0.0.1:1" }));
  const proc = Bun.spawn(["bun", CLI, "login"], {
    cwd: dir,
    env: { PATH: process.env.PATH ?? "", HOME: dir, HUSH_CONFIG_DIR: dir },
    stdin: new Response("hush_secret\n"),
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(await new Response(proc.stderr).text()).toContain("pass --api http://127.0.0.1:1");
  expect(await proc.exited).toBe(EXIT.usage);
});

test("refuse remote HTTP even for a saved host", () => {
  expect(() => resolveApiUrl("http://example.com", undefined, {})).toThrow("HTTPS");
  expect(resolveApiUrl("http://localhost:8787", undefined, {})).toBe("http://localhost:8787");
  const env = { HUSH_CONFIG_DIR: makeTemp() };
  writeCredentials(
    { version: 1, hosts: { "http://example.com": { token: "unused", tokenId: "test", orgSlug: "test" } } },
    env,
  );
  expect(() => resolveApiUrl(undefined, undefined, env)).toThrow("HTTPS");
});
