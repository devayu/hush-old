import type { VercelDeployState } from "@hush/shared";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { vercelTargets } from "../db/schema";
import type { Deployment, Installation, VercelClient } from "./client";
import { undeployedSince } from "./links";

/** Between "ready" and people seeing it, Vercel moves the domains over. */
const GOING_LIVE_MS = 2 * 60_000;

export function deployState(
  since: Date,
  live: Deployment | undefined,
  newest: Deployment | undefined,
): VercelDeployState {
  if (!live && !newest) return "none";
  if (live && live.createdAt >= since.getTime()) return "live";
  if (!newest || newest.createdAt < since.getTime()) return live ? "stale" : "failed";
  if (newest.state === "ERROR" || newest.state === "CANCELED") return "failed";
  if (newest.state === "READY") return Date.now() - newest.createdAt < GOING_LIVE_MS ? "building" : "stale";
  return "building";
}

/** Asks Vercel only while hush knows of no live deployment newer than the values. */
export async function checkDeploy(
  db: Db,
  client: VercelClient,
  to: Installation,
  link: { projectId: string; vercelProjectId: string },
): Promise<{ state: VercelDeployState; name: string; live?: Deployment }> {
  const row = and(eq(vercelTargets.projectId, link.projectId), eq(vercelTargets.target, "production"));
  const target = db.select().from(vercelTargets).where(row).get();
  const since = target && undeployedSince(target);
  if (!since) return { state: "live", name: "" };
  const { name, live, newest } = await client.production(to, link.vercelProjectId);
  const state = deployState(since, live, newest);
  if (state === "live" && live) {
    db.update(vercelTargets)
      .set({ deployedAt: new Date(live.createdAt) })
      .where(row)
      .run();
  }
  return { state, name, live };
}
