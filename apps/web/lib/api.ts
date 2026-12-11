import "server-only";
import { cookies, headers } from "next/headers";
import { type ApiFetchInit, createApiFetch } from "./api-core";
import { serverEnv } from "./env";

export { ApiError } from "./api-core";

/** Only our own session cookies are forwarded to the API. */
export function filterQuickieCookies(all: { name: string; value: string }[]): string {
  return all
    .filter((c) => c.name.startsWith("quickie.") || c.name.startsWith("__Secure-quickie."))
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
}

export function firstForwardedFor(value: string | null): string {
  return value?.split(",")[0]?.trim() ?? "";
}

/**
 * Server components and actions call the API through this (PLAN C2 item 2):
 * forwards quickie cookies, the proxy secret, the client IP and a request id.
 */
export async function apiFetch<T>(path: string, init: Omit<ApiFetchInit, "headers"> = {}): Promise<T> {
  const { apiUrl, proxySecret } = serverEnv();
  const [jar, h] = await Promise.all([cookies(), headers()]);
  const forward: Record<string, string> = { "x-request-id": crypto.randomUUID() };
  const cookie = filterQuickieCookies(jar.getAll());
  if (cookie) forward.cookie = cookie;
  const ip = firstForwardedFor(h.get("x-forwarded-for"));
  if (ip) forward["x-quickie-client-ip"] = ip;
  const ua = h.get("user-agent");
  if (ua) forward["user-agent"] = ua;
  const core = createApiFetch({ apiUrl, proxySecret, fetch, timeoutMs: 5000 });
  return core<T>(path, { ...init, headers: forward });
}
