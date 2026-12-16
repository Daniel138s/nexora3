import type { NextConfig } from "next";

/**
 * The browser only ever talks to this app's own origin. Next forwards
 * /api/v1/* to the Express API. Benefits: no CORS, and the SameSite=strict
 * refresh cookie works in production without sharing a parent domain.
 */
const API_ORIGIN = process.env.API_ORIGIN ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  // Allow Next's development HMR endpoint through Arena's proxied live-preview origin.
  allowedDevOrigins: ["*.e2b.app"],
  // Enables a minimal production container with only the standalone server output.
  output: "standalone",

  async rewrites() {
    return [{ source: "/api/v1/:path*", destination: `${API_ORIGIN}/api/v1/:path*` }];
  },
};

export default nextConfig;
