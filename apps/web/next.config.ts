import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const root = fileURLToPath(new URL("../..", import.meta.url));

const SECURITY_HEADERS = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // For browsers that do not know `frame-ancestors`.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), display-capture=()",
  },
];

const nextConfig: NextConfig = {
  // Limit the lifetime of metadata prefetched on link intent. Unprefetched pages stay dynamic.
  // A megabyte of secrets grows to 1.4 when it is sealed.
  experimental: { staleTimes: { static: 30 }, serverActions: { bodySizeLimit: "2mb" } },
  // Dev mode would print action arguments, which include secret values and passwords.
  logging: { serverFunctions: false },
  poweredByHeader: false,
  headers: async () => [
    // The script policy differs per page view, so `proxy.ts` sets it.
    { source: "/:path*", headers: SECURITY_HEADERS },
    // Opening the install script in a browser shows it instead of downloading it.
    { source: "/install", headers: [{ key: "Content-Type", value: "text/plain; charset=utf-8" }] },
  ],
  transpilePackages: ["@hush/shared"],
  outputFileTracingRoot: root,
  turbopack: { root },
};

export default nextConfig;
