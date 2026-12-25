import "server-only";
import { type MeResponse, SLUG_RE } from "@hush/shared";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { ApiError, apiFetch } from "./api";

type MeResult =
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

/** What the page of this request reads, so the shell can tell a slow page from a fast one. */
export const pageReads = cache((): Promise<unknown>[] => []);

/**
 * Resolves the `[org]` segment for a page: 401 -> /login, API down -> throw
 * (the segment's error.tsx renders ApiErrorPanel), unknown org -> not-found.tsx.
 */
async function requireOrg(slug: string): Promise<{ me: MeResponse; org: Org }> {
  const result = await getMe();
  if (!result.ok) {
    if (result.reason === "unauthenticated") redirect("/login");
    throw new Error("api_unreachable");
  }
  const org = result.me.orgs.find((o) => o.slug === slug);
  if (!org) notFound();
  return { me: result.me, org };
}

/**
 * Start metadata reads alongside /me. Each API endpoint independently enforces
 * membership. Resolve the session first so a 401 or unknown org keeps its normal
 * redirect / not-found handling even if a parallel read also failed.
 */
export async function loadOrgPage<T>(slug: string, read: (org: string) => Promise<T>): Promise<[Org, T]> {
  if (!SLUG_RE.test(slug)) notFound();
  const reading = read(slug);
  pageReads().push(reading);
  const [session, data] = await Promise.allSettled([requireOrg(slug), reading]);
  if (session.status === "rejected") throw session.reason;
  if (data.status === "rejected") throw data.reason;
  return [session.value.org, data.value];
}
