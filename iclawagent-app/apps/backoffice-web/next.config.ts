import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // "standalone" copies traced files through symlinks, which fails on Windows
  // without developer mode. Set NEXT_OUTPUT=default to skip it for local builds;
  // the Cloudflare Pages build does not use the standalone output.
  output: process.env.NEXT_OUTPUT === "default" ? undefined : "standalone",
  outputFileTracingRoot: path.join(__dirname, "../.."),
};

export default nextConfig;
