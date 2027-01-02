import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async headers() {
    return [{
      // Packaged Samsung apps have an opaque (null) browser origin. This
      // endpoint returns public aircraft data and accepts no credentials.
      source: "/api/aircraft",
      has: [{ type: "header", key: "origin", value: "null" }],
      headers: [
        { key: "Access-Control-Allow-Origin", value: "null" },
        { key: "Access-Control-Allow-Methods", value: "GET, OPTIONS" },
        { key: "Vary", value: "Origin" },
      ],
    }, {
      // The fixed native TV bundle reads its QR-scoped flight list from file://.
      source: "/api/own-flights/:path*",
      has: [{ type: "header", key: "origin", value: "null" }],
      headers: [
        { key: "Access-Control-Allow-Origin", value: "null" },
        { key: "Access-Control-Allow-Methods", value: "GET, OPTIONS" },
        { key: "Vary", value: "Origin" },
      ],
    }];
  },
};

export default nextConfig;
