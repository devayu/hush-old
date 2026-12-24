import type { Config } from "../config";
import type { Vault } from "../crypto/vault";
import type { Db } from "../db/client";
import type { Logger } from "../log";
import type { Alerts } from "../services/alerts";
import { createVercelClient } from "./client";
import { createVercelSync } from "./sync";

/** Undefined when no Vercel integration is configured. */
export function createVercel(deps: { db: Db; vault: Vault; config: Config; log: Logger; alerts: Alerts }) {
  if (!deps.config.vercel) return undefined;
  const client = createVercelClient(deps.config.vercel);
  return { client, sync: createVercelSync({ ...deps, client }) };
}

export type Vercel = NonNullable<ReturnType<typeof createVercel>>;
