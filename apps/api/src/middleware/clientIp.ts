import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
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

/** 100.64.0.0/10, the shared range Railway's edge connects from. Not routable from the internet. */
function isSharedRange(ip: string): boolean {
  const m = /^(?:::ffff:)?100\.(\d+)\.\d+\.\d+$/.exec(ip);
  return m !== null && Number(m[1]) >= 64 && Number(m[1]) <= 127;
}

/**
 * C6 step 2. Trusted proxy secret -> `x-hush-client-ip`; else rightmost
 * `X-Forwarded-For` when the peer is loopback (Caddy); else `edgeIpHeader` when the
 * peer is the hosting edge; else the socket address.
 */
export function resolveClientIp(opts: {
  peer: string;
  trusted: boolean;
  header: (name: string) => string | undefined;
  edgeIpHeader?: string;
}): string {
  const { peer, header } = opts;
  if (opts.trusted) {
    const forwarded = header("x-hush-client-ip");
    if (forwarded) return forwarded.trim();
  }
  if (peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1") {
    return header("x-forwarded-for")?.split(",").pop()?.trim() || peer;
  }
  if (opts.edgeIpHeader && isSharedRange(peer)) {
    const ip = header(opts.edgeIpHeader)?.trim();
    if (ip && isIP(ip)) return ip;
  }
  return peer;
}

export function clientIp(proxySecret: string, edgeIpHeader?: string) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const presented = c.req.header("x-hush-proxy-secret");
    const trusted = presented !== undefined && safeEqual(presented, proxySecret);
    c.set("proxyTrusted", trusted);
    c.set(
      "clientIp",
      resolveClientIp({ peer: socketAddress(c), trusted, header: (name) => c.req.header(name), edgeIpHeader }),
    );
    await next();
  });
}
