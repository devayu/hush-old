import type { Role } from "@hush/shared";
import { HttpError } from "../errors";
import type { Principal } from "./principal";

export type Action =
  | "org.read"
  | "project.read"
  | "project.write"
  | "project.delete"
  | "env.write"
  | "env.delete"
  | "secret.list"
  | "secret.read"
  | "secret.export"
  | "secret.write"
  | "token.read"
  | "token.manage"
  | "audit.read"
  | "vercel.manage";

export const ALL_ACTIONS: readonly Action[] = [
  "org.read",
  "project.read",
  "project.write",
  "project.delete",
  "env.write",
  "env.delete",
  "secret.list",
  "secret.read",
  "secret.export",
  "secret.write",
  "token.read",
  "token.manage",
  "audit.read",
  "vercel.manage",
];

const ROLE_GRANTS: Record<Role, ReadonlySet<Action>> = {
  owner: new Set(ALL_ACTIONS),
  admin: new Set(ALL_ACTIONS),
  member: new Set(ALL_ACTIONS.filter((a) => a !== "audit.read" && a !== "vercel.manage")),
  viewer: new Set<Action>(["org.read", "project.read", "secret.list", "token.read"]),
};

const READ_SCOPE: readonly Action[] = ["org.read", "project.read", "secret.list", "secret.read", "secret.export"];
const WRITE_EXTRA: readonly Action[] = ["project.write", "env.write", "secret.write"];
/** Deleting a project or environment also drops its version history, so a scoped (CI) token cannot. */
const UNRESTRICTED_WRITE_EXTRA: readonly Action[] = [
  "project.delete",
  "env.delete",
  "token.read",
  "token.manage",
  "audit.read",
];

const ENV_SCOPED_ACTIONS: ReadonlySet<Action> = new Set([
  "secret.list",
  "secret.read",
  "secret.export",
  "secret.write",
]);

function scopeGrants(p: Extract<Principal, { kind: "token" }>): ReadonlySet<Action> {
  const s = new Set<Action>(READ_SCOPE);
  if (p.scope === "write") {
    for (const a of WRITE_EXTRA) s.add(a);
    if (!p.projectId && !p.environmentId) {
      for (const a of UNRESTRICTED_WRITE_EXTRA) s.add(a);
    }
  }
  return s;
}

export type PolicyResource = {
  orgId: string;
  projectId?: string;
  environmentId?: string;
  tokenId?: string;
};

/** Role grants intersected with token scope; restriction mismatches are 404. */
export function authorize(p: Principal, action: Action, res: PolicyResource, role: Role): void {
  if (p.kind === "token") {
    if (p.orgId !== res.orgId) throw new HttpError(404, "not_found", "Not found.");

    // Any token may revoke itself.
    if (action === "token.manage" && res.tokenId !== undefined && res.tokenId === p.tokenId) {
      return;
    }

    if (p.projectId && res.projectId && p.projectId !== res.projectId) {
      throw new HttpError(404, "not_found", "Not found.");
    }
    if (p.environmentId && res.environmentId && p.environmentId !== res.environmentId) {
      throw new HttpError(404, "not_found", "Not found.");
    }

    // Restricted tokens cannot create projects (403) or act across environments.
    if (action === "project.write" && !res.projectId && (p.projectId || p.environmentId)) {
      throw new HttpError(403, "forbidden", "Restricted tokens cannot create projects.");
    }
    if (p.environmentId) {
      if (action === "project.write" || (action === "env.write" && !res.environmentId)) {
        throw new HttpError(403, "forbidden", "This token is restricted to a single environment.");
      }
      if (!res.environmentId && ENV_SCOPED_ACTIONS.has(action)) {
        throw new HttpError(403, "forbidden", "This token is restricted to a single environment.");
      }
    }

    if (!scopeGrants(p).has(action)) throw new HttpError(403, "forbidden", "This token cannot do that.");
  }
  if (!ROLE_GRANTS[role].has(action)) throw new HttpError(403, "forbidden", "Your role cannot do that.");
}

export type TokenCreateTarget = {
  orgId: string;
  scope: "read" | "write";
  projectId?: string | null;
  environmentId?: string | null;
};

/**
 * New tokens cannot exceed the creator's scope or escape its restriction.
 * Always enforces `token.manage` first (so read/restricted tokens and viewers get 403,
 * and cross-org tokens get 404).
 */
export function authorizeTokenCreate(p: Principal, target: TokenCreateTarget, role: Role): void {
  authorize(p, "token.manage", { orgId: target.orgId }, role);
  if (target.environmentId && !target.projectId) {
    throw new HttpError(400, "validation_failed", "Environment restriction requires a project.");
  }
  if (p.kind === "token") {
    // Otherwise a program on that computer could make itself a token that outlives the login.
    if (p.login) {
      throw new HttpError(
        403,
        "forbidden",
        "This computer's sign-in can't create tokens. Create one in the dashboard.",
      );
    }
    if (target.scope === "write" && p.scope === "read") {
      throw new HttpError(403, "forbidden", "Cannot mint a token with broader scope.");
    }
    if (p.projectId && target.projectId !== p.projectId) {
      throw new HttpError(403, "forbidden", "Cannot mint a token outside your project restriction.");
    }
    if (p.environmentId && target.environmentId !== p.environmentId) {
      throw new HttpError(403, "forbidden", "Cannot mint a token outside your environment restriction.");
    }
  }
}

/** Returns the single projectId a project-restricted token may see, or null if unrestricted. */
export function allowedProjectId(p: Principal): string | null {
  return p.kind === "token" ? p.projectId : null;
}
