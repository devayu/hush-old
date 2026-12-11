import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MeResponse } from "@quickie/shared";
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
function makeTemp(prefix = "quickie-prec-"): string {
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
  });
};

describe("D2 resolution precedence", () => {
  test("API URL: --api > QUICKIE_API_URL > .quickie.json > only host in credentials", () => {
    const cfgDir = makeTemp();
    const env = { QUICKIE_CONFIG_DIR: cfgDir } as NodeJS.ProcessEnv;
    writeCredentials(
      {
        version: 1,
        hosts: {
          "https://cred.example.com": { token: "qkt_cred", tokenId: "t1", orgSlug: "cred-org" },
        },
      },
      env,
    );
    const pf = { api: "https://pf.example.com/" };

    expect(resolveApiUrl("https://flag.example.com/", pf, { ...env, QUICKIE_API_URL: "https://env.example.com" })).toBe(
      "https://flag.example.com",
    );
    expect(resolveApiUrl(undefined, pf, { ...env, QUICKIE_API_URL: "https://env.example.com/" })).toBe(
      "https://env.example.com",
    );
    expect(resolveApiUrl(undefined, pf, env)).toBe("https://pf.example.com");
    expect(resolveApiUrl(undefined, undefined, env)).toBe("https://cred.example.com");

    // Multiple hosts without explicit source -> exit 2
    writeCredentials(
      {
        version: 1,
        hosts: {
          "https://a.example.com": { token: "qkt_a", tokenId: "t1", orgSlug: "o1" },
          "https://b.example.com": { token: "qkt_b", tokenId: "t2", orgSlug: "o2" },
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

  test("Token: QUICKIE_TOKEN > credentials for resolved API URL; missing -> exit 3", () => {
    const cfgDir = makeTemp();
    const env = { QUICKIE_CONFIG_DIR: cfgDir } as NodeJS.ProcessEnv;
    writeCredentials(
      {
        version: 1,
        hosts: { "https://a.example.com": { token: "qkt_stored", tokenId: "tid-1", orgSlug: "org-a" } },
      },
      env,
    );

    const fromEnv = resolveTokenInfo("https://a.example.com", { ...env, QUICKIE_TOKEN: "qkt_env" });
    expect(fromEnv.token).toBe("qkt_env");
    expect(fromEnv.fromEnv).toBe(true);

    const fromCreds = resolveTokenInfo("https://a.example.com", env);
    expect(fromCreds.token).toBe("qkt_stored");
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

  test("Org: --org > QUICKIE_ORG > .quickie.json > token org (credentials or /v1/me)", async () => {
    const pf = { org: "pf-org" };
    const envTok = { token: "qkt_env", fromEnv: true };
    const credTok = { token: "qkt_cred", tokenId: "t1", credOrgSlug: "cred-org", fromEnv: false };

    expect(
      await resolveOrg("flag-org", pf, "https://a.example.com", envTok, {
        env: { QUICKIE_ORG: "env-org" },
        fetchMe: stubMe("me-org"),
      }),
    ).toBe("flag-org");

    expect(
      await resolveOrg(undefined, pf, "https://a.example.com", envTok, {
        env: { QUICKIE_ORG: "env-org" },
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

    // Token from QUICKIE_TOKEN falls back to GET /v1/me
    expect(
      await resolveOrg(undefined, undefined, "https://a.example.com", envTok, {
        env: {},
        fetchMe: stubMe("me-org"),
      }),
    ).toBe("me-org");
  });

  test("Project and Env: flag > env var > .quickie.json > exit 2", () => {
    const pf = { project: "pf-proj", environment: "pf-env" };

    expect(resolveProject("flag-p", pf, { QUICKIE_PROJECT: "env-p" })).toBe("flag-p");
    expect(resolveProject(undefined, pf, { QUICKIE_PROJECT: "env-p" })).toBe("env-p");
    expect(resolveProject(undefined, pf, {})).toBe("pf-proj");
    try {
      resolveProject(undefined, undefined, {});
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(CliError);
      expect((e as CliError).exitCode).toBe(EXIT.usage);
    }

    expect(resolveEnv("flag-e", pf, { QUICKIE_ENV: "env-e" })).toBe("flag-e");
    expect(resolveEnv(undefined, pf, { QUICKIE_ENV: "env-e" })).toBe("env-e");
    expect(resolveEnv(undefined, pf, {})).toBe("pf-env");
    try {
      resolveEnv(undefined, undefined, {});
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(CliError);
      expect((e as CliError).exitCode).toBe(EXIT.usage);
    }
  });

  test("findProjectFile walks up to .quickie.json and stops at .git boundary", () => {
    const root = makeTemp();
    writeFileSync(join(root, PROJECT_FILE), JSON.stringify({ project: "outer" }));
    const repo = join(root, "repo");
    const sub = join(repo, "a", "b");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(sub, { recursive: true });

    // Stopped at repo/.git, so outer .quickie.json is not picked up
    expect(findProjectFile(sub)).toBeNull();

    // Once repo/.quickie.json exists, nested dirs find it
    writeFileSync(join(repo, PROJECT_FILE), JSON.stringify({ project: "inner", environment: "dev" }));
    const found = findProjectFile(sub);
    expect(found?.data.project).toBe("inner");
  });

  test("credentials file with group/world permissions is refused (exit 2)", () => {
    const cfgDir = makeTemp();
    const env = { QUICKIE_CONFIG_DIR: cfgDir } as NodeJS.ProcessEnv;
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
        env: { QUICKIE_CONFIG_DIR: cfgDir, QUICKIE_TOKEN: "qkt_test", QUICKIE_PROJECT: "env-proj" },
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
        QUICKIE_CONFIG_DIR: cfgDir,
        QUICKIE_API_URL: "http://127.0.0.1:1",
        QUICKIE_TOKEN: "qkt_test",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const exitCode = await proc.exited;
    expect(exitCode).toBe(EXIT.usage);
  });
});
