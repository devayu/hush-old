import type { Role } from "@quickie/shared";
import type { Principal } from "./auth/principal";
import type { environments, orgs, projects } from "./db/schema";

export type ResolvedOrg = typeof orgs.$inferSelect & { role: Role };
export type ResolvedProject = typeof projects.$inferSelect;
export type ResolvedEnv = typeof environments.$inferSelect;

/** Hono context variables set by the middleware chain (C6). */
export type AppEnv = {
  Variables: {
    requestId: string;
    clientIp: string;
    proxyTrusted: boolean;
    authRequest: Request;
    principal: Principal;
    org: ResolvedOrg;
    project: ResolvedProject;
    environment: ResolvedEnv;
  };
};
