import type { Context } from "hono";
import type { AppEnv } from "../context";
import { HttpError } from "../errors";

/** For what only a signed-in person may do. A token never can, whatever its scope. */
export function requireSession(c: Context<AppEnv>) {
  const p = c.get("principal");
  if (p.kind !== "session") throw new HttpError(403, "forbidden", "Sign in to the dashboard to do that.");
  return p;
}
