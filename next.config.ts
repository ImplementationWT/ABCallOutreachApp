import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A self-contained server (.next/standalone) for the Docker image
  output: "standalone",
  // No on-screen Next.js indicator in development (errors still show)
  devIndicators: false,
  // Pages removed from the Outreach Manager: their content moved (not permanent, the routes may be reused)
  async redirects() {
    return [
      { source: "/mgr/pool", destination: "/prp/cts", permanent: false },
      { source: "/mgr/sync", destination: "/mgr/leads", permanent: false },
    ];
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
