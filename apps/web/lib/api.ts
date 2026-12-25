import "server-only";
import { SEAL_HEADER } from "@hush/shared";
import { cookies, headers } from "next/headers";
import { type ApiFetchInit, createApiFetch } from "./api-core";
import { apiTransport } from "./api-transport";
import { serverEnv } from "./env";

export { ApiError } from "./api-core";

/** Only our own session cookies are forwarded to the API. */
function filterHushCookies(all: { name: string; value: string }[]): string {
  return all
    .filter((c) => c.name.startsWith("hush.") || c.name.startsWith("__Secure-hush."))
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
}

function firstForwardedFor(value: string | null): string {
  return value?.split(",")[0]?.trim() ?? "";
}

/**
 * Server components and actions call the API through this:
 * forwards hush cookies, the proxy secret, the client IP and a request id.
 */
export async function apiFetch<T>(
  path: string,
  {
    ifMatch,
    sealKey,
    // Long enough for a read to wait until a new version of the API has started.
    timeoutMs = 8000,
    ...init
  }: Omit<ApiFetchInit, "headers"> & { ifMatch?: string; timeoutMs?: number; sealKey?: string } = {},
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
  if (ifMatch !== undefined) forward["if-match"] = `"${ifMatch}"`;
  if (sealKey !== undefined) forward[SEAL_HEADER] = sealKey;
  const core = createApiFetch({ apiUrl, proxySecret, fetch: apiTransport, timeoutMs });
  return core<T>(path, { ...init, headers: forward });
}
