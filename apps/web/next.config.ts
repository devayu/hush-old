import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const root = fileURLToPath(new URL("../..", import.meta.url));

const nextConfig: NextConfig = {
  poweredByHeader: false,
  transpilePackages: ["@quickie/shared"],
  outputFileTracingRoot: root,
  turbopack: { root },
};

export default nextConfig;
