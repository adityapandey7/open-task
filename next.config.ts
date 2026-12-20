import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Stop `next dev` writing AGENTS.md; agent guidance lives in CLAUDE.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // `next dev` would otherwise print server action arguments (names, email
  // addresses, link tokens) to the terminal.
  logging: { serverFunctions: false },
  // pdfkit reads its own data files at run time (E09 S79).
  serverExternalPackages: ["pdfkit"],
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    return [
      {
        // The no-login approval page and its file (S44): the address holds the
        // token, so it is never sent on to another site, indexed or kept.
        source: "/approve/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
        ],
      },
    ];
  },
};

export default nextConfig;
