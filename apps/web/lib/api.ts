import "server-only";
import { SEAL_HEADER } from "@hush/shared";
import { cookies, headers } from "next/headers";
import { type ApiFetchInit, createApiFetch } from "./api-core";
import { apiTransport } from "./api-transport";
import { serverEnv } from "./env";

export { ApiError } from "./api-core";

/** Only our own session cookies are forwarded to the API. */
export function filterHushCookies(all: { name: string; value: string }[]): string {
  return all
    .filter((c) => c.name.startsWith("hush.") || c.name.startsWith("__Secure-hush."))
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
}

export function firstForwardedFor(value: string | null): string {
  return value?.split(",")[0]?.trim() ?? "";
}

/**
 * Server components and actions call the API through this (PLAN C2 item 2):
 * forwards hush cookies, the proxy secret, the client IP and a request id.
 */
export async function apiFetch<T>(
  path: string,
  init: Omit<ApiFetchInit, "headers"> & { ifMatch?: string; timeoutMs?: number; sealKey?: string } = {},
): Promise<T> {
  const [jar, h] = await Promise.all([cookies(), headers()]);
  const { apiUrl, proxySecret } = serverEnv();
  const forward: Record<string, string> = { "x-request-id": crypto.randomUUID() };
  const cookie = filterHushCookies(jar.getAll());
  if (cookie) forward.cookie = cookie;
  const ip = firstForwardedFor(h.get("x-forwarded-for"));
  if (ip) forward["x-hush-client-ip"] = ip;
  const ua = h.get("user-agent");
  if (ua) forward["user-agent"] = ua;
  // Optimistic concurrency for secret writes (PUT E/secrets/:key answers 412 on mismatch).
  if (init.ifMatch !== undefined) forward["if-match"] = `"${init.ifMatch}"`;
  if (init.sealKey !== undefined) forward[SEAL_HEADER] = init.sealKey;
  // Long enough for a read to wait until a new version of the API has started.
  const timeoutMs = init.timeoutMs ?? 8000;
  const core = createApiFetch({ apiUrl, proxySecret, fetch: apiTransport, timeoutMs });
  const { ifMatch: _ifMatch, timeoutMs: _timeoutMs, sealKey: _sealKey, ...rest } = init;
  return core<T>(path, { ...rest, headers: forward });
}
