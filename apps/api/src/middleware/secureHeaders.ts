import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context";

/** The API only speaks JSON to programs. A browser must never render, frame, sniff or keep an answer. */
export const secureHeaders = createMiddleware<AppEnv>(async (c, next) => {
  await next();
  const h = c.res.headers;
  h.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
  h.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-Frame-Options", "DENY");
  h.set("Referrer-Policy", "no-referrer");
  h.set("Cross-Origin-Resource-Policy", "same-origin");
  if (!h.has("Cache-Control")) h.set("Cache-Control", "private, no-store");
});
