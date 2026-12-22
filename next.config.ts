import type { NextConfig } from "next";
import { FILE_POLICY, FILE_ROUTES, securityHeaders } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  // Stop `next dev` writing AGENTS.md; agent guidance lives in CLAUDE.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // `next dev` would otherwise print server action arguments (names, email
  // addresses, link tokens) to the terminal.
  logging: { serverFunctions: false },
  // pdfkit reads its own data files at run time (E09 S79).
  serverExternalPackages: ["pdfkit"],
  // A git worktree whose node_modules is a junction to another folder sets
  // NEXT_TURBOPACK_ROOT to that folder's parent (see CLAUDE.md); normally unset.
  ...(process.env.NEXT_TURBOPACK_ROOT
    ? { turbopack: { root: process.env.NEXT_TURBOPACK_ROOT } }
    : {}),
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders(process.env.NODE_ENV === "development") },
      // After the rule above: the last match wins.
      ...FILE_ROUTES.map((source) => ({
        source,
        headers: [{ key: "Content-Security-Policy", value: FILE_POLICY }],
      })),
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
