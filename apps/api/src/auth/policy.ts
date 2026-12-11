import type { Role } from "@quickie/shared";
import { HttpError } from "../errors";
import type { Principal } from "./principal";

export type Action =
  | "org.read"
  | "project.read"
  | "project.write"
  | "env.write"
  | "secret.list"
  | "secret.read"
  | "secret.export"
  | "secret.write"
  | "token.read"
  | "token.manage"
  | "audit.read";

const ALL: readonly Action[] = [
  "org.read",
  "project.read",
  "project.write",
  "env.write",
  "secret.list",
  "secret.read",
  "secret.export",
  "secret.write",
  "token.read",
  "token.manage",
  "audit.read",
];

const ROLE_GRANTS: Record<Role, ReadonlySet<Action>> = {
  owner: new Set(ALL),
  admin: new Set(ALL),
  member: new Set(ALL.filter((a) => a !== "audit.read")),
  viewer: new Set<Action>(["org.read", "project.read", "secret.list", "token.read"]),
};

const READ_SCOPE: readonly Action[] = ["org.read", "project.read", "secret.list", "secret.read", "secret.export"];
const WRITE_EXTRA: readonly Action[] = ["project.write", "env.write", "secret.write"];
const UNRESTRICTED_WRITE_EXTRA: readonly Action[] = ["token.read", "token.manage", "audit.read"];

function scopeGrants(p: Extract<Principal, { kind: "token" }>): ReadonlySet<Action> {
  const s = new Set<Action>(READ_SCOPE);
  if (p.scope === "write") {
    for (const a of WRITE_EXTRA) s.add(a);
    if (!p.projectId && !p.environmentId) for (const a of UNRESTRICTED_WRITE_EXTRA) s.add(a);
  }
  return s;
}

/** C5: role grants intersected with token scope; restriction mismatches are 404. */
export function authorize(
  p: Principal,
  action: Action,
  res: { orgId: string; projectId?: string; environmentId?: string },
  role: Role,
): void {
  if (p.kind === "token") {
    if (p.orgId !== res.orgId) throw new HttpError(404, "not_found", "Not found.");
    if (p.projectId && res.projectId && p.projectId !== res.projectId) {
      throw new HttpError(404, "not_found", "Not found.");
    }
    if (p.environmentId && res.environmentId && p.environmentId !== res.environmentId) {
      throw new HttpError(404, "not_found", "Not found.");
    }
    if (!scopeGrants(p).has(action)) throw new HttpError(403, "forbidden", "This token cannot do that.");
  }
  if (!ROLE_GRANTS[role].has(action)) throw new HttpError(403, "forbidden", "Your role cannot do that.");
}
