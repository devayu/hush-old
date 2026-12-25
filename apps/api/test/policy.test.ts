import { describe, expect, test } from "bun:test";
import type { Role } from "@hush/shared";
import { type Action, ALL_ACTIONS, allowedProjectId, authorize, authorizeTokenCreate } from "../src/auth/policy";
import type { Principal } from "../src/auth/principal";
import { HttpError } from "../src/errors";

const ORG_A = "org-a";
const ORG_B = "org-b";
const PROJ_1 = "proj-1";
const PROJ_2 = "proj-2";
const ENV_DEV = "env-dev";
const ENV_PROD = "env-prod";

const ROLES: readonly Role[] = ["owner", "admin", "member", "viewer"];

const EXPECTED_ROLE_GRANTS: Record<Role, ReadonlySet<Action>> = {
  owner: new Set(ALL_ACTIONS),
  admin: new Set(ALL_ACTIONS),
  member: new Set(ALL_ACTIONS.filter((a) => a !== "audit.read" && a !== "vercel.manage")),
  viewer: new Set<Action>(["org.read", "project.read", "secret.list", "token.read"]),
};

const READ_ACTIONS = new Set<Action>(["org.read", "project.read", "secret.list", "secret.read", "secret.export"]);
const WRITE_RESTRICTED_ACTIONS = new Set<Action>([...READ_ACTIONS, "project.write", "env.write", "secret.write"]);

const sessionP: Principal = { kind: "session", userId: "u1", sessionId: "s1" };

function makeToken(
  overrides: Partial<Extract<Principal, { kind: "token" }>> = {},
): Extract<Principal, { kind: "token" }> {
  return {
    kind: "token",
    userId: "u1",
    tokenId: "tok-1",
    orgId: ORG_A,
    scope: "write",
    projectId: null,
    environmentId: null,
    login: false,
    expiresAt: null,
    ...overrides,
  };
}

function runStatus(fn: () => void): number {
  try {
    fn();
    return 200;
  } catch (e) {
    if (e instanceof HttpError) return e.status;
    throw e;
  }
}

describe("policy action table", () => {
  test("session principal: role x action matrix", () => {
    const res = { orgId: ORG_A, projectId: PROJ_1, environmentId: ENV_DEV };
    for (const role of ROLES) {
      for (const action of ALL_ACTIONS) {
        const expected = EXPECTED_ROLE_GRANTS[role].has(action) ? 200 : 403;
        expect(runStatus(() => authorize(sessionP, action, res, role))).toBe(expected);
      }
    }
  });

  test("unrestricted read token: role x action intersection", () => {
    const tok = makeToken({ scope: "read" });
    const res = { orgId: ORG_A, projectId: PROJ_1, environmentId: ENV_DEV };
    for (const role of ROLES) {
      for (const action of ALL_ACTIONS) {
        const expected = EXPECTED_ROLE_GRANTS[role].has(action) && READ_ACTIONS.has(action) ? 200 : 403;
        expect(runStatus(() => authorize(tok, action, res, role))).toBe(expected);
      }
    }
  });

  test("unrestricted write token: role x action intersection", () => {
    const tok = makeToken({ scope: "write" });
    const res = { orgId: ORG_A, projectId: PROJ_1, environmentId: ENV_DEV };
    for (const role of ROLES) {
      for (const action of ALL_ACTIONS) {
        // Where secrets go is for a signed-in person to decide.
        const expected = EXPECTED_ROLE_GRANTS[role].has(action) && action !== "vercel.manage" ? 200 : 403;
        expect(runStatus(() => authorize(tok, action, res, role))).toBe(expected);
      }
    }
  });

  test("project-restricted write token: drops token.read, token.manage, audit.read", () => {
    const tok = makeToken({ scope: "write", projectId: PROJ_1 });
    const res = { orgId: ORG_A, projectId: PROJ_1, environmentId: ENV_DEV };
    for (const role of ROLES) {
      for (const action of ALL_ACTIONS) {
        const expected = EXPECTED_ROLE_GRANTS[role].has(action) && WRITE_RESTRICTED_ACTIONS.has(action) ? 200 : 403;
        expect(runStatus(() => authorize(tok, action, res, role))).toBe(expected);
      }
    }
  });

  test("env-restricted write token: allowed only on its env for secret/env ops, blocked on project.write", () => {
    const tok = makeToken({ scope: "write", projectId: PROJ_1, environmentId: ENV_DEV });
    const res = { orgId: ORG_A, projectId: PROJ_1, environmentId: ENV_DEV };
    const allowedForEnvWrite = new Set<Action>([...READ_ACTIONS, "env.write", "secret.write"]);
    for (const role of ROLES) {
      for (const action of ALL_ACTIONS) {
        const expected = EXPECTED_ROLE_GRANTS[role].has(action) && allowedForEnvWrite.has(action) ? 200 : 403;
        expect(runStatus(() => authorize(tok, action, res, role))).toBe(expected);
      }
    }
    // Env-restricted token cannot create an env (no environmentId) or read project-wide matrix.
    expect(runStatus(() => authorize(tok, "env.write", { orgId: ORG_A, projectId: PROJ_1 }, "owner"))).toBe(403);
    expect(runStatus(() => authorize(tok, "secret.list", { orgId: ORG_A, projectId: PROJ_1 }, "owner"))).toBe(403);
    // Still can read its project metadata.
    expect(runStatus(() => authorize(tok, "project.read", { orgId: ORG_A, projectId: PROJ_1 }, "owner"))).toBe(200);
  });

  test("restriction mismatches return 404 (never 403)", () => {
    const tokOrg = makeToken({ orgId: ORG_A });
    expect(runStatus(() => authorize(tokOrg, "org.read", { orgId: ORG_B }, "owner"))).toBe(404);

    const tokProj = makeToken({ scope: "write", projectId: PROJ_1 });
    expect(runStatus(() => authorize(tokProj, "project.read", { orgId: ORG_A, projectId: PROJ_2 }, "owner"))).toBe(404);
    expect(
      runStatus(() =>
        authorize(tokProj, "secret.export", { orgId: ORG_A, projectId: PROJ_2, environmentId: ENV_DEV }, "owner"),
      ),
    ).toBe(404);

    const tokEnv = makeToken({ scope: "read", projectId: PROJ_1, environmentId: ENV_DEV });
    expect(
      runStatus(() =>
        authorize(tokEnv, "secret.export", { orgId: ORG_A, projectId: PROJ_1, environmentId: ENV_PROD }, "owner"),
      ),
    ).toBe(404);
  });

  test("restricted tokens cannot create projects (403)", () => {
    const tokProj = makeToken({ scope: "write", projectId: PROJ_1 });
    expect(runStatus(() => authorize(tokProj, "project.write", { orgId: ORG_A }, "owner"))).toBe(403);

    const tokEnv = makeToken({ scope: "write", projectId: PROJ_1, environmentId: ENV_DEV });
    expect(runStatus(() => authorize(tokEnv, "project.write", { orgId: ORG_A }, "owner"))).toBe(403);

    // Unrestricted write token can create projects.
    const tokUnrestricted = makeToken({ scope: "write" });
    expect(runStatus(() => authorize(tokUnrestricted, "project.write", { orgId: ORG_A }, "owner"))).toBe(200);
  });

  test("any token may revoke itself, but not other tokens", () => {
    const readEnvTok = makeToken({
      tokenId: "self-tok",
      scope: "read",
      projectId: PROJ_1,
      environmentId: ENV_DEV,
    });
    // Self-revoke allowed even for read-only, env-restricted, viewer-owned token.
    expect(
      runStatus(() => authorize(readEnvTok, "token.manage", { orgId: ORG_A, tokenId: "self-tok" }, "viewer")),
    ).toBe(200);
    // Revoking another token is forbidden.
    expect(
      runStatus(() => authorize(readEnvTok, "token.manage", { orgId: ORG_A, tokenId: "other-tok" }, "owner")),
    ).toBe(403);
    // Cross-org self-revoke is 404.
    expect(runStatus(() => authorize(readEnvTok, "token.manage", { orgId: ORG_B, tokenId: "self-tok" }, "owner"))).toBe(
      404,
    );
  });

  test("no privilege escalation on token creation", () => {
    const readTok = makeToken({ scope: "read" });
    const projWriteTok = makeToken({ scope: "write", projectId: PROJ_1 });
    const envWriteTok = makeToken({ scope: "write", projectId: PROJ_1, environmentId: ENV_DEV });
    const fullWriteTok = makeToken({ scope: "write" });

    // Read token cannot mint read or write tokens.
    expect(runStatus(() => authorizeTokenCreate(readTok, { orgId: ORG_A, scope: "read" }, "owner"))).toBe(403);
    expect(runStatus(() => authorizeTokenCreate(readTok, { orgId: ORG_A, scope: "write" }, "owner"))).toBe(403);

    // Restricted write tokens cannot mint tokens at all.
    expect(runStatus(() => authorizeTokenCreate(projWriteTok, { orgId: ORG_A, scope: "read" }, "owner"))).toBe(403);
    expect(
      runStatus(() => authorizeTokenCreate(projWriteTok, { orgId: ORG_A, scope: "write", projectId: PROJ_1 }, "owner")),
    ).toBe(403);
    expect(
      runStatus(() =>
        authorizeTokenCreate(
          envWriteTok,
          { orgId: ORG_A, scope: "read", projectId: PROJ_1, environmentId: ENV_DEV },
          "owner",
        ),
      ),
    ).toBe(403);

    // Viewer session cannot mint tokens.
    expect(runStatus(() => authorizeTokenCreate(sessionP, { orgId: ORG_A, scope: "read" }, "viewer"))).toBe(403);
    expect(runStatus(() => authorizeTokenCreate(sessionP, { orgId: ORG_A, scope: "write" }, "viewer"))).toBe(403);

    // Cross-org token gets 404.
    expect(runStatus(() => authorizeTokenCreate(fullWriteTok, { orgId: ORG_B, scope: "read" }, "owner"))).toBe(404);

    // Unrestricted write token & owner/admin/member session can mint read/write, restricted or unrestricted.
    for (const creator of [sessionP, fullWriteTok]) {
      for (const role of ["owner", "admin", "member"] as const) {
        expect(runStatus(() => authorizeTokenCreate(creator, { orgId: ORG_A, scope: "read" }, role))).toBe(200);
        expect(runStatus(() => authorizeTokenCreate(creator, { orgId: ORG_A, scope: "write" }, role))).toBe(200);
        expect(
          runStatus(() =>
            authorizeTokenCreate(
              creator,
              { orgId: ORG_A, scope: "read", projectId: PROJ_1, environmentId: ENV_DEV },
              role,
            ),
          ),
        ).toBe(200);
      }
    }

    // Env restriction without project is rejected.
    expect(
      runStatus(() => authorizeTokenCreate(sessionP, { orgId: ORG_A, scope: "read", environmentId: ENV_DEV }, "owner")),
    ).toBe(400);
  });

  test("allowedProjectId helper", () => {
    expect(allowedProjectId(sessionP)).toBeNull();
    expect(allowedProjectId(makeToken())).toBeNull();
    expect(allowedProjectId(makeToken({ projectId: PROJ_1 }))).toBe(PROJ_1);
  });
});
