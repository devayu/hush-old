import "server-only";

/** Server-only config. The web app holds no DB access and no BETTER_AUTH_SECRET (PLAN F5). */
export function serverEnv(): { apiUrl: string; proxySecret: string } {
  const apiUrl = process.env.HUSH_API_URL;
  const proxySecret = process.env.HUSH_PROXY_SECRET;
  if (!apiUrl || !proxySecret) {
    throw new Error("HUSH_API_URL and HUSH_PROXY_SECRET must be set (see apps/web/.env.example)");
  }
  // Session cookies and the proxy secret travel over this link.
  if (!/^https:\/\/|^http:\/\/(?:localhost|127\.0\.0\.1)(?::|\/|$)/.test(apiUrl)) {
    throw new Error("HUSH_API_URL must use https");
  }
  return { apiUrl: apiUrl.replace(/\/+$/, ""), proxySecret };
}
