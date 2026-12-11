import "server-only";
import type { MeResponse } from "@quickie/shared";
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
