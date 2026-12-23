import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const root = fileURLToPath(new URL("../..", import.meta.url));

const nextConfig: NextConfig = {
  // Limit the lifetime of metadata prefetched on link intent. Unprefetched pages stay dynamic.
  experimental: { staleTimes: { static: 30 } },
  // Dev mode would print action arguments, which include secret values and passwords.
  logging: { serverFunctions: false },
  poweredByHeader: false,
  // Opening the install script in a browser shows it instead of downloading it.
  headers: async () => [{ source: "/install", headers: [{ key: "Content-Type", value: "text/plain; charset=utf-8" }] }],
  transpilePackages: ["@hush/shared"],
  outputFileTracingRoot: root,
  turbopack: { root },
};

export default nextConfig;
