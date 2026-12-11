import "server-only";
import type { MeResponse } from "@quickie/shared";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { ApiError, apiFetch } from "./api";

export type MeResult =
  | { ok: true; me: MeResponse }
  | { ok: false; reason: "unauthenticated" }
  | { ok: false; reason: "down" | "degraded"; requestId?: string };

/**
 * `GET /v1/me`, deduplicated per request (layout + page share one call).
 * Network errors and 5xx become a degraded result so the shell still renders.
 */
export const getMe = cache(async (): Promise<MeResult> => {
  try {
    return { ok: true, me: await apiFetch<MeResponse>("/v1/me") };
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    if (e.status === 401) return { ok: false, reason: "unauthenticated" };
    if (e.code === "kek_unavailable") return { ok: false, reason: "degraded", requestId: e.requestId };
    if (e.code === "api_unreachable" || e.status >= 500) return { ok: false, reason: "down", requestId: e.requestId };
    throw e;
  }
});

type Org = MeResponse["orgs"][number];

/**
 * Resolves the `[org]` segment for a page: 401 -> /login, API down -> throw
 * (the segment's error.tsx renders ApiErrorPanel), unknown org -> not-found.tsx.
 */
export async function requireOrg(slug: string): Promise<{ me: MeResponse; org: Org }> {
  const result = await getMe();
  if (!result.ok) {
    if (result.reason === "unauthenticated") redirect("/login");
    throw new Error("api_unreachable");
  }
  const org = result.me.orgs.find((o) => o.slug === slug);
  if (!org) notFound();
  return { me: result.me, org };
}
