import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { entryCachePath, tokenCacheDir } from "../src/cache";
import { writeCredentials } from "../src/config";
import { execCli, startMockApi } from "./helpers";

describe("D6 cache-run integration (PLAN M3 verify matrix)", () => {
  let rootDir = "";

  beforeAll(() => {
    rootDir = mkdtempSync(join(tmpdir(), "quickie-cache-run-"));
  });

  afterAll(() => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  function makeSandbox() {
    const dir = mkdtempSync(join(rootDir, "case-"));
    const keychainFile = join(dir, "keychain.json");
    return { dir, keychainFile };
  }

  test("TTL hit, 304 refresh, offline within/beyond maxStale, --no-stale, --refresh, prod offline -> exit 5, --no-stale prod -> 5", async () => {
    const api = startMockApi();
    api.setSecret("demo", "dev", "HELLO", "world");
    api.setSecret("demo", "prod", "HELLO", "prod-world");
    const { dir, keychainFile } = makeSandbox();

    const env = (extra: Record<string, string | undefined> = {}) => ({
      HOME: dir,
      QUICKIE_CONFIG_DIR: dir,
      QUICKIE_TEST_KEYCHAIN_FILE: keychainFile,
      QUICKIE_API_URL: api.url,
      QUICKIE_TOKEN: api.token,
      ...extra,
    });

    try {
      // 1. Two consecutive runs within TTL -> export counter stays 1
      const r1 = await execCli(
        ["run", "-p", "demo", "-e", "dev", "--org", "me", "--", "bun", "-e", "process.stdout.write(process.env.HELLO)"],
        { cwd: dir, env: env() },
      );
      expect(r1.exitCode).toBe(0);
      expect(r1.stdout).toBe("world");
      expect(api.exportHits.length).toBe(1);
      expect(api.exportHits[0]?.status).toBe(200);

      // Verify 0600 file mode and zero plaintext on disk
      const devCache = entryCachePath(dir, {
        apiUrl: api.url,
        token: api.token,
        org: "me",
        project: "demo",
        env: "dev",
      });
      expect(existsSync(devCache)).toBe(true);
      expect(statSync(devCache).mode & 0o777).toBe(0o600);
      expect(readFileSync(devCache, "latin1")).not.toContain("world");

      const r2 = await execCli(
        ["run", "-p", "demo", "-e", "dev", "--org", "me", "--", "bun", "-e", "process.stdout.write(process.env.HELLO)"],
        { cwd: dir, env: env() },
      );
      expect(r2.exitCode).toBe(0);
      expect(r2.stdout).toBe("world");
      expect(api.exportHits.length).toBe(1); // zero requests on TTL hit

      // 2. With QUICKIE_CACHE_TTL=0, second run sends If-None-Match -> counter 2, status 304, stdout world
      const r3 = await execCli(
        ["run", "-p", "demo", "-e", "dev", "--org", "me", "--", "bun", "-e", "process.stdout.write(process.env.HELLO)"],
        { cwd: dir, env: env({ QUICKIE_CACHE_TTL: "0" }) },
      );
      expect(r3.exitCode).toBe(0);
      expect(r3.stdout).toBe("world");
      expect(api.exportHits.length).toBe(2);
      expect(api.exportHits[1]?.status).toBe(304);
      expect(api.exportHits[1]?.ifNoneMatch).toBeTruthy();

      // 3. Populate prod cache; prod within TTL STILL makes one request per run (304 on 2nd)
      const p1 = await execCli(
        [
          "run",
          "-p",
          "demo",
          "-e",
          "prod",
          "--org",
          "me",
          "--",
          "bun",
          "-e",
          "process.stdout.write(process.env.HELLO)",
        ],
        { cwd: dir, env: env({ QUICKIE_CACHE_TTL: "3600" }) },
      );
      expect(p1.exitCode).toBe(0);
      expect(p1.stdout).toBe("prod-world");
      expect(api.exportHits.length).toBe(3);
      expect(api.exportHits[2]?.status).toBe(200);

      const p2 = await execCli(
        [
          "run",
          "-p",
          "demo",
          "-e",
          "prod",
          "--org",
          "me",
          "--",
          "bun",
          "-e",
          "process.stdout.write(process.env.HELLO)",
        ],
        { cwd: dir, env: env({ QUICKIE_CACHE_TTL: "3600" }) },
      );
      expect(p2.exitCode).toBe(0);
      expect(p2.stdout).toBe("prod-world");
      expect(api.exportHits.length).toBe(4);
      expect(api.exportHits[3]?.status).toBe(304);

      // 4. Stop the server -> test offline cases
      api.stop();

      // Non-prod offline within maxStale (TTL=0 forces contact, fails -> stale fallback) -> WARNING + world + exit 0
      const offOk = await execCli(
        ["run", "-p", "demo", "-e", "dev", "--org", "me", "--", "bun", "-e", "process.stdout.write(process.env.HELLO)"],
        { cwd: dir, env: env({ QUICKIE_CACHE_TTL: "0" }) },
      );
      expect(offOk.exitCode).toBe(0);
      expect(offOk.stdout).toBe("world");
      expect(offOk.stderr).toMatch(/WARNING API unreachable/);

      // Non-prod offline beyond maxStale (QUICKIE_CACHE_MAX_STALE=0) -> exit 4
      const offExpired = await execCli(["run", "-p", "demo", "-e", "dev", "--org", "me", "--", "true"], {
        cwd: dir,
        env: env({ QUICKIE_CACHE_TTL: "0", QUICKIE_CACHE_MAX_STALE: "0" }),
      });
      expect(offExpired.exitCode).toBe(4);

      // Non-prod offline with --no-stale -> exit 4
      const offNoStale = await execCli(["run", "-p", "demo", "-e", "dev", "--org", "me", "--no-stale", "--", "true"], {
        cwd: dir,
        env: env({ QUICKIE_CACHE_TTL: "0" }),
      });
      expect(offNoStale.exitCode).toBe(4);

      // Non-prod offline with --refresh -> exit 4
      const offRefresh = await execCli(["run", "-p", "demo", "-e", "dev", "--org", "me", "--refresh", "--", "true"], {
        cwd: dir,
        env: env(),
      });
      expect(offRefresh.exitCode).toBe(4);

      // Prod offline with fresh, valid cache entry -> exit 5 and NO child started
      const sentinel = join(dir, "prod-child-ran");
      const prodOff = await execCli(
        [
          "run",
          "-p",
          "demo",
          "-e",
          "prod",
          "--org",
          "me",
          "--",
          "bun",
          "-e",
          `require("node:fs").writeFileSync(${JSON.stringify(sentinel)}, "ran")`,
        ],
        { cwd: dir, env: env() },
      );
      expect(prodOff.exitCode).toBe(5);
      expect(prodOff.stderr).toContain("prod never uses cached secrets");
      expect(existsSync(sentinel)).toBe(false);

      // -e prod --no-stale -> exit 5 (NOT exit 2 usage error)
      const prodNoStale = await execCli(
        ["run", "-p", "demo", "-e", "prod", "--org", "me", "--no-stale", "--", "true"],
        { cwd: dir, env: env() },
      );
      expect(prodNoStale.exitCode).toBe(5);
    } finally {
      api.stop();
    }
  });

  test("401 deletes token cache dir & exits 3; 404 deletes entry; --no-cache sends no If-None-Match and leaves cache untouched", async () => {
    const api = startMockApi();
    api.setSecret("demo", "dev", "HELLO", "world");
    api.setSecret("demo", "staging", "HELLO", "stage-world");
    const { dir, keychainFile } = makeSandbox();

    const env = (extra: Record<string, string | undefined> = {}) => ({
      HOME: dir,
      QUICKIE_CONFIG_DIR: dir,
      QUICKIE_TEST_KEYCHAIN_FILE: keychainFile,
      QUICKIE_API_URL: api.url,
      QUICKIE_TOKEN: api.token,
      ...extra,
    });

    try {
      // Seed cache for dev and staging
      expect(
        (await execCli(["run", "-p", "demo", "-e", "dev", "--org", "me", "--", "true"], { cwd: dir, env: env() }))
          .exitCode,
      ).toBe(0);
      expect(
        (await execCli(["run", "-p", "demo", "-e", "staging", "--org", "me", "--", "true"], { cwd: dir, env: env() }))
          .exitCode,
      ).toBe(0);

      const devPath = entryCachePath(dir, {
        apiUrl: api.url,
        token: api.token,
        org: "me",
        project: "demo",
        env: "dev",
      });
      const stgPath = entryCachePath(dir, {
        apiUrl: api.url,
        token: api.token,
        org: "me",
        project: "demo",
        env: "staging",
      });
      expect(existsSync(devPath)).toBe(true);
      expect(existsSync(stgPath)).toBe(true);
      const devBefore = readFileSync(devPath);

      // --no-cache sends no If-None-Match and leaves cache file untouched
      const hitsBefore = api.exportHits.length;
      const nc = await execCli(
        [
          "run",
          "-p",
          "demo",
          "-e",
          "dev",
          "--org",
          "me",
          "--no-cache",
          "--",
          "bun",
          "-e",
          "process.stdout.write(process.env.HELLO)",
        ],
        { cwd: dir, env: env() },
      );
      expect(nc.exitCode).toBe(0);
      expect(nc.stdout).toBe("world");
      expect(api.exportHits.length).toBe(hitsBefore + 1);
      expect(api.exportHits.at(-1)?.ifNoneMatch).toBeNull();
      expect(readFileSync(devPath)).toEqual(devBefore);

      // 404 deletes only that entry and exits 1
      api.deleteEnv("demo", "staging");
      const gone = await execCli(["run", "-p", "demo", "-e", "staging", "--org", "me", "--refresh", "--", "true"], {
        cwd: dir,
        env: env(),
      });
      expect(gone.exitCode).toBe(1);
      expect(existsSync(stgPath)).toBe(false);
      expect(existsSync(devPath)).toBe(true);

      // 401 deletes entire token cache dir and exits 3
      api.revokeToken(api.token);
      const unauth = await execCli(["run", "-p", "demo", "-e", "dev", "--org", "me", "--refresh", "--", "true"], {
        cwd: dir,
        env: env(),
      });
      expect(unauth.exitCode).toBe(3);
      expect(existsSync(tokenCacheDir(dir, api.token))).toBe(false);
    } finally {
      api.stop();
    }
  });

  test("invalidation on set, rm, import, logout, token revoke ID, and cache clear", async () => {
    const api = startMockApi();
    api.setSecret("demo", "dev", "HELLO", "v1");
    const { dir, keychainFile } = makeSandbox();

    // Store credentials so tokenId is recorded in `<tokenFp>/token-id` and logout removes host entry
    writeCredentials(
      {
        version: 1,
        hosts: {
          [api.url]: { token: api.token, tokenId: api.tokenId, orgSlug: api.orgSlug },
        },
      },
      { QUICKIE_CONFIG_DIR: dir },
    );

    const env = (extra: Record<string, string | undefined> = {}) => ({
      HOME: dir,
      QUICKIE_CONFIG_DIR: dir,
      QUICKIE_TEST_KEYCHAIN_FILE: keychainFile,
      QUICKIE_API_URL: api.url,
      ...extra,
    });

    const devPath = entryCachePath(dir, { apiUrl: api.url, token: api.token, org: "me", project: "demo", env: "dev" });
    const tDir = tokenCacheDir(dir, api.token);

    try {
      // Populate cache
      const r1 = await execCli(
        ["run", "-p", "demo", "-e", "dev", "--", "bun", "-e", "process.stdout.write(process.env.HELLO)"],
        { cwd: dir, env: env() },
      );
      expect(r1.stdout).toBe("v1");
      expect(existsSync(devPath)).toBe(true);

      // set invalidates cache -> next run sees v2 immediately (even inside TTL)
      expect(
        (await execCli(["set", "HELLO", "-p", "demo", "-e", "dev"], { cwd: dir, env: env(), stdin: "v2\n" })).exitCode,
      ).toBe(0);
      expect(existsSync(devPath)).toBe(false);
      const r2 = await execCli(
        ["run", "-p", "demo", "-e", "dev", "--", "bun", "-e", "process.stdout.write(process.env.HELLO)"],
        { cwd: dir, env: env() },
      );
      expect(r2.stdout).toBe("v2");
      expect(existsSync(devPath)).toBe(true);

      // import invalidates cache
      const dotfile = join(dir, "imp.env");
      writeFileSync(dotfile, "EXTRA=imported\n");
      expect((await execCli(["import", dotfile, "-p", "demo", "-e", "dev"], { cwd: dir, env: env() })).exitCode).toBe(
        0,
      );
      expect(existsSync(devPath)).toBe(false);

      // Re-populate, then rm invalidates cache
      expect((await execCli(["run", "-p", "demo", "-e", "dev", "--", "true"], { cwd: dir, env: env() })).exitCode).toBe(
        0,
      );
      expect(existsSync(devPath)).toBe(true);
      expect((await execCli(["rm", "EXTRA", "-y", "-p", "demo", "-e", "dev"], { cwd: dir, env: env() })).exitCode).toBe(
        0,
      );
      expect(existsSync(devPath)).toBe(false);

      // Re-populate, then cache clear deletes cache dir and keychain item
      expect((await execCli(["run", "-p", "demo", "-e", "dev", "--", "true"], { cwd: dir, env: env() })).exitCode).toBe(
        0,
      );
      expect(existsSync(tDir)).toBe(true);
      expect((await execCli(["cache", "clear"], { cwd: dir, env: env() })).exitCode).toBe(0);
      expect(existsSync(join(dir, "cache"))).toBe(false);

      // Create a second token, populate cache with it, then revoke it via primary token -> deletes second token's cache dir
      const created = await execCli(["token", "create", "--name", "secondary"], { cwd: dir, env: env() });
      expect(created.exitCode).toBe(0);
      const secTok = created.stdout.trim();
      const secMeta = [...api.tokens.values()].find((t) => t.token === secTok)?.meta;
      expect(secMeta).toBeDefined();

      // Store secondary token in a second host/config or credentials so token-id is written
      const secCfg = mkdtempSync(join(rootDir, "sec-"));
      const secKeychain = join(secCfg, "kc.json");
      writeCredentials(
        { version: 1, hosts: { [api.url]: { token: secTok, tokenId: secMeta?.id ?? "", orgSlug: api.orgSlug } } },
        { QUICKIE_CONFIG_DIR: secCfg },
      );
      expect(
        (
          await execCli(["run", "-p", "demo", "-e", "dev", "--", "true"], {
            cwd: secCfg,
            env: {
              HOME: secCfg,
              QUICKIE_CONFIG_DIR: secCfg,
              QUICKIE_TEST_KEYCHAIN_FILE: secKeychain,
              QUICKIE_API_URL: api.url,
            },
          })
        ).exitCode,
      ).toBe(0);
      const secTokDir = tokenCacheDir(secCfg, secTok);
      expect(existsSync(secTokDir)).toBe(true);

      // Revoke secondary token (using primary token via QUICKIE_TOKEN in secCfg so local cache matches)
      const rev = await execCli(["token", "revoke", secMeta?.id ?? ""], {
        cwd: secCfg,
        env: {
          HOME: secCfg,
          QUICKIE_CONFIG_DIR: secCfg,
          QUICKIE_TEST_KEYCHAIN_FILE: secKeychain,
          QUICKIE_API_URL: api.url,
          QUICKIE_TOKEN: api.token,
        },
      });
      expect(rev.exitCode).toBe(0);
      expect(existsSync(secTokDir)).toBe(false);

      // Re-populate primary cache, then logout -> self-revokes, deletes token cache dir & host entry
      expect((await execCli(["run", "-p", "demo", "-e", "dev", "--", "true"], { cwd: dir, env: env() })).exitCode).toBe(
        0,
      );
      expect(existsSync(tDir)).toBe(true);
      const out = await execCli(["logout"], { cwd: dir, env: env() });
      expect(out.exitCode).toBe(0);
      expect(api.revokedTokenIds).toContain(api.tokenId);
      expect(existsSync(tDir)).toBe(false);
      const credsAfter = JSON.parse(readFileSync(join(dir, "credentials.json"), "utf8")) as {
        hosts: Record<string, unknown>;
      };
      expect(credsAfter.hosts[api.url]).toBeUndefined();
    } finally {
      api.stop();
    }
  });
});
