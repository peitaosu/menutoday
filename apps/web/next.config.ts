import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin({
  experimental: {
    createMessagesDeclaration: "./messages/zh.json"
  }
});

const apiTarget = process.env.INTERNAL_API_URL ?? "http://127.0.0.1:3001";

const nextConfig: NextConfig = {
  distDir: process.env.PLAYWRIGHT_TEST === "1" ? "build" : ".next",
  transpilePackages: ["@menu-today/api-client", "@menu-today/domain"],
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${apiTarget}/api/:path*`
      }
    ];
  }
};

export default withNextIntl(nextConfig);
