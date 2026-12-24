import "server-only";
import type { AuthConfigResponse } from "@hush/shared";
import { cache } from "react";
import { serverEnv } from "./env";

/** Which sign-in options the server offers. Falls back to password only when the API does not answer. */
export const getAuthConfig = cache(async (): Promise<AuthConfigResponse> => {
  try {
    const res = await fetch(`${serverEnv().apiUrl}/auth-config`, {
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) return (await res.json()) as AuthConfigResponse;
  } catch {
    // Fall through: the page shows its own API status.
  }
  return { signup: false, github: false, email: false, botCheck: null, vercel: false };
});
