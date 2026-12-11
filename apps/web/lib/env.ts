import "server-only";

/** Server-only config. The web app holds no DB access and no BETTER_AUTH_SECRET (PLAN F5). */
export function serverEnv(): { apiUrl: string; proxySecret: string } {
  const apiUrl = process.env.QUICKIE_API_URL;
  const proxySecret = process.env.QUICKIE_PROXY_SECRET;
  if (!apiUrl || !proxySecret) {
    throw new Error("QUICKIE_API_URL and QUICKIE_PROXY_SECRET must be set (see apps/web/.env.example)");
  }
  return { apiUrl: apiUrl.replace(/\/+$/, ""), proxySecret };
}
