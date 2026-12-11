import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context";
import { errorResponse } from "../errors";

/**
 * Gate for `/api/auth/*`: 404 unless the request carries the proxy secret
 * (checked constant-time by `clientIp`). Builds `authRequest` with the secret
 * stripped and `x-quickie-client-ip` set to the trusted client IP.
 */
export const proxyGate = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get("proxyTrusted")) return errorResponse(c, 404, "not_found", "Not found.");
  const raw = c.req.raw;
  const headers = new Headers(raw.headers);
  headers.delete("x-quickie-proxy-secret");
  headers.set("x-quickie-client-ip", c.get("clientIp"));
  headers.set("x-request-id", c.get("requestId"));
  const hasBody = raw.method !== "GET" && raw.method !== "HEAD";
  const init: RequestInit & { duplex?: "half" } = {
    method: raw.method,
    headers,
    body: hasBody ? raw.body : undefined,
    redirect: "manual",
  };
  if (hasBody) init.duplex = "half";
  c.set("authRequest", new Request(raw.url, init));
  await next();
});
