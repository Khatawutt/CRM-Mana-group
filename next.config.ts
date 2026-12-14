import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Internal back-office app: every page is per-user and dynamic, so Cache Components
  // and partial prefetching are left off for now.
  serverExternalPackages: ["@electric-sql/pglite"],
  poweredByHeader: false,
  devIndicators: { position: "bottom-right" }, // keep the sidebar sign-out button clear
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
