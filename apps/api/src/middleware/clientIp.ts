import { timingSafeEqual } from "node:crypto";
import { BlockList, isIP } from "node:net";
import { getConnInfo } from "hono/bun";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context";

function safeEqual(a: string, b: string): boolean {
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

/** Railway's edge connects from here. Not routable from the internet. */
export const RAILWAY_EDGE = "100.64.0.0/10";

/** Comma-separated ranges, such as `10.0.1.0/24`. Throws on anything else, so a typo cannot widen it. */
export function parseRanges(value: string): BlockList {
  const list = new BlockList();
  for (const part of value.split(",")) {
    const [ip = "", bits = "", ...rest] = part.trim().split("/");
    const family = isIP(ip);
    const size = Number(bits);
    if (!family || rest.length || !/^\d+$/.test(bits) || size < 1 || size > (family === 4 ? 32 : 128))
      throw new Error("invalid address range");
    list.addSubnet(ip, size, family === 4 ? "ipv4" : "ipv6");
  }
  return list;
}

function isEdge(peer: string, edge: BlockList): boolean {
  const ip = peer.replace(/^::ffff:(?=\d+\.)/, "");
  const family = isIP(ip);
  return family !== 0 && edge.check(ip, family === 4 ? "ipv4" : "ipv6");
}

/**
 * Trusted proxy secret -> `x-hush-client-ip`; else rightmost
 * `X-Forwarded-For` when the peer is loopback (Caddy); else `X-Real-IP` when the
 * peer is in `edge`, the hosting edge; else the socket address.
 */
export function resolveClientIp(opts: {
  peer: string;
  trusted: boolean;
  header: (name: string) => string | undefined;
  edge?: BlockList;
}): string {
  const { peer, header } = opts;
  if (opts.trusted) {
    const forwarded = header("x-hush-client-ip");
    if (forwarded) return forwarded.trim();
  }
  if (peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1") {
    return header("x-forwarded-for")?.split(",").pop()?.trim() || peer;
  }
  if (opts.edge && isEdge(peer, opts.edge)) {
    const ip = header("x-real-ip")?.trim();
    if (ip && isIP(ip)) return ip;
  }
  return peer;
}

export function clientIp(proxySecret: string, edge?: BlockList) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const presented = c.req.header("x-hush-proxy-secret");
    const trusted = presented !== undefined && safeEqual(presented, proxySecret);
    c.set("proxyTrusted", trusted);
    c.set("clientIp", resolveClientIp({ peer: socketAddress(c), trusted, header: (name) => c.req.header(name), edge }));
    await next();
  });
}
