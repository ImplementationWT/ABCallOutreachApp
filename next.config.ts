import type { NextConfig } from "next";
import { oldPaths } from "./lib/state/pages";

const nextConfig: NextConfig = {
  // A self-contained server (.next/standalone) for the Docker image
  output: "standalone",
  // No on-screen Next.js indicator in development (errors still show)
  devIndicators: false,
  // The addresses had the app in front (/mgr/reports): the old ones lead to the new ones
  async redirects() {
    return oldPaths().map(x => ({ ...x, permanent: false }));
  },
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
