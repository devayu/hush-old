import type { Context } from "hono";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import type { Auth } from "./better-auth";
import { ensurePersonalOrg } from "./personal-org";
import type { Principal } from "./principal";

/**
 * Session path (C4). Only considered when the proxy secret was valid.
 * Rejects users with `disabledAt` set. Repairs a missing personal org (C3).
 */
export async function verifyWebSession(c: Context<AppEnv>, auth: Auth, db: Db): Promise<Principal | null> {
  if (!c.get("proxyTrusted")) return null;
  const cookie = c.req.header("cookie");
  if (!cookie) return null;
  const res = await auth.api.getSession({ headers: new Headers({ cookie }) });
  if (!res) return null;
  const disabledAt = (res.user as { disabledAt?: Date | null }).disabledAt;
  if (disabledAt) return null;
  ensurePersonalOrg(db, { id: res.user.id, email: res.user.email });
  return { kind: "session", userId: res.user.id, sessionId: res.session.id };
}
