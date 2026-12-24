import { describe, expect, test } from "bun:test";
import type { ProjectListItem, TokenMeta } from "@hush/shared";
import { defaultProject, setupProgress, setupProject, setupToken, usableTokens } from "../lib/setup";

const project = (slug: string, counts: Record<string, number>): ProjectListItem => ({
  id: slug,
  slug,
  name: slug,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  envCount: Object.keys(counts).length,
  secretCount: 0,
  missingCount: 0,
  envs: Object.entries(counts)
    .map(([env, secretCount], position) => ({ slug: env, name: env, position, secretCount, missingCount: 0 }))
    .reverse(),
});

const token = (id: string, over: Partial<TokenMeta> = {}): TokenMeta => ({
  id,
  name: id,
  displayPrefix: "hush_x",
  scope: "read",
  projectSlug: null,
  envSlug: null,
  expiresAt: null,
  lastUsedAt: null,
  lastUsedIp: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  revokedAt: null,
  alerts: true,
  ...over,
});
const USED = { lastUsedAt: "2026-12-02T00:00:00.000Z" };

describe("setup project", () => {
  test("works in the first environment by position, or the first that holds secrets", () => {
    expect(setupProject(project("a", { dev: 0, staging: 0, prod: 0 })).env).toBe("dev");
    expect(setupProject(project("a", { dev: 0, staging: 0, prod: 4 }))).toMatchObject({ env: "prod", secretCount: 4 });
  });

  test("survives a project with no environments", () => {
    expect(setupProject(project("a", {}))).toMatchObject({ env: "dev", secretCount: 0 });
  });

  test("picks a project with secrets over an empty one", () => {
    const list = [project("empty", { dev: 0 }), project("full", { dev: 2 })].map(setupProject);
    expect(defaultProject(list)?.slug).toBe("full");
    expect(defaultProject([])).toBeNull();
  });
});

describe("setup tokens", () => {
  const app = setupProject(project("app", { dev: 1 }));

  test("ignores revoked and expired tokens", () => {
    const list = [
      token("revoked", { ...USED, revokedAt: "2026-12-03T00:00:00.000Z" }),
      token("expired", { ...USED, expiresAt: "2026-12-03T00:00:00.000Z" }),
    ];
    expect(usableTokens(list, Date.parse("2026-12-04T00:00:00.000Z"))).toEqual([]);
  });

  test("a token for another project or environment does not count", () => {
    const list = usableTokens([
      token("other", { ...USED, projectSlug: "other" }),
      token("prod", { ...USED, projectSlug: "app", envSlug: "prod" }),
    ]);
    expect(setupToken(list, app)).toEqual({ used: null, waiting: null });
  });

  test("waits on the newest unused token", () => {
    const list = usableTokens([token("old"), token("new", { createdAt: "2026-12-05T00:00:00.000Z" })]);
    expect(setupToken(list, app).waiting?.id).toBe("new");
  });
});

describe("setup progress", () => {
  test("a new account starts at the project", () => {
    expect(setupProgress(null, [])).toMatchObject({ next: "project", count: 0 });
  });

  test("a used token without a project does not skip ahead", () => {
    expect(setupProgress(null, usableTokens([token("t", USED)]))).toMatchObject({ next: "project", count: 0 });
  });

  test("moves on as the data appears", () => {
    const empty = setupProject(project("app", { dev: 0 }));
    const filled = setupProject(project("app", { dev: 3 }));
    expect(setupProgress(empty, []).next).toBe("secrets");
    expect(setupProgress(filled, usableTokens([token("t")])).next).toBe("computer");
    expect(setupProgress(filled, usableTokens([token("t", USED)]))).toMatchObject({ next: "run", count: 3 });
  });

  test("a computer connected before any secrets still asks for the secrets", () => {
    const empty = setupProject(project("app", { dev: 0 }));
    expect(setupProgress(empty, usableTokens([token("t", USED)]))).toMatchObject({ next: "secrets", count: 2 });
  });
});
