import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  transpilePackages: ["@lineup/shared"],
  turbopack: {
    // The Anchor browser bundle still names Node's fs in a code path the app never runs (NodeWallet).
    resolveAlias: { fs: { browser: "./src/lib/empty-module.ts" } },
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
