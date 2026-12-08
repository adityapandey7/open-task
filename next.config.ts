import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Stop `next dev` writing AGENTS.md; agent guidance lives in CLAUDE.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  cacheComponents: true,
  partialPrefetching: true,
};

export default nextConfig;
