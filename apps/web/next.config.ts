import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const root = fileURLToPath(new URL("../..", import.meta.url));

const nextConfig: NextConfig = {
  // Limit the lifetime of metadata prefetched on link intent. Unprefetched pages stay dynamic.
  experimental: { staleTimes: { static: 30 } },
  poweredByHeader: false,
  transpilePackages: ["@hush/shared"],
  outputFileTracingRoot: root,
  turbopack: { root },
};

export default nextConfig;
