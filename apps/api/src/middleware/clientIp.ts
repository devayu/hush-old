import { timingSafeEqual } from "node:crypto";
import { getConnInfo } from "hono/bun";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context";

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) {
    // still spend comparable time
    timingSafeEqual(ab, ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

function socketAddress(c: Parameters<typeof getConnInfo>[0]): string {
  try {
    return getConnInfo(c).remote.address ?? "";
  } catch {
    // app.request() in tests has no socket
    return "";
  }
}

/**
 * C6 step 2. Trusted proxy secret -> `x-quickie-client-ip`; else rightmost
 * `X-Forwarded-For` when the peer is loopback (Caddy); else the socket address.
 */
export function clientIp(proxySecret: string) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const presented = c.req.header("x-quickie-proxy-secret");
    const trusted = presented !== undefined && safeEqual(presented, proxySecret);
    c.set("proxyTrusted", trusted);

    const peer = socketAddress(c);
    let ip = peer;
    const forwardedClient = c.req.header("x-quickie-client-ip");
    if (trusted && forwardedClient) {
      ip = forwardedClient.trim();
    } else if (peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1") {
      const xff = c.req.header("x-forwarded-for");
      const last = xff?.split(",").pop()?.trim();
      if (last) ip = last;
    }
    c.set("clientIp", ip);
    await next();
  });
}
