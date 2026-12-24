import type { Role } from "@hush/shared";
import type { Principal } from "./auth/principal";
import type { environments, orgs, projects } from "./db/schema";

type ResolvedOrg = typeof orgs.$inferSelect & { role: Role };
type ResolvedProject = typeof projects.$inferSelect;
type ResolvedEnv = typeof environments.$inferSelect;

/** Hono context variables set by the middleware chain. */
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
