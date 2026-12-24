import "server-only";
import type { AuthConfigResponse } from "@hush/shared";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import { apiTransport } from "./api-transport";
import { serverEnv } from "./env";

/** Kept for a minute. A failure throws, so it is not kept. */
const readAuthConfig = unstable_cache(
  async (apiUrl: string) => {
    const res = await apiTransport(`${apiUrl}/auth-config`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`auth-config answered ${res.status}`);
    return (await res.json()) as AuthConfigResponse;
  },
  ["auth-config"],
  { revalidate: 60 },
);

/** Which sign-in options the server offers. Falls back to password only when the API does not answer. */
export const getAuthConfig = cache(async (): Promise<AuthConfigResponse> => {
  try {
    return await readAuthConfig(serverEnv().apiUrl);
  } catch {
    // Fall through: the page shows its own API status.
  }
  return { signup: false, github: false, email: false, botCheck: null, vercel: false };
});
