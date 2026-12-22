// The security headers of every answer (E01 S101), used by next.config.ts. These
// replace a header of the same name that a route sets itself, so a route with a
// stricter rule of its own must be listed here too.

/** Stored files, as the routes set it: whatever the file is, it can run nothing. */
export const FILE_ROUTES = [
  "/api/tasks/:id/files/:fileId",
  "/portal/tasks/:id/files/:fileId",
  "/approve/:token/file",
];
export const FILE_POLICY = "default-src 'none'; sandbox";

/** What a page may load, send to and be shown in. Everything the app uses is its own. */
export function contentSecurityPolicy(development: boolean): string {
  return Object.entries({
    "default-src": "'self'",
    // Next puts its start-up data in inline scripts. A nonce would need every
    // page to be rendered per request, and pages here are partly prerendered.
    // `next dev` also needs eval and its reload socket.
    "script-src": `'self' 'unsafe-inline'${development ? " 'unsafe-eval'" : ""}`,
    "style-src": "'self' 'unsafe-inline'",
    // blob: is the preview of a file, on the portal's Approvals page.
    "img-src": "'self' data: blob:",
    "frame-src": "'self' blob:",
    "object-src": "'self' blob:",
    "font-src": "'self'",
    "connect-src": `'self'${development ? " ws:" : ""}`,
    "base-uri": "'self'",
    "form-action": "'self'",
    "frame-ancestors": "'self'",
  })
    .map(([name, value]) => `${name} ${value}`)
    .join("; ");
}

export const securityHeaders = (development: boolean) => [
  { key: "Content-Security-Policy", value: contentSecurityPolicy(development) },
  // For browsers without frame-ancestors.
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Addresses may hold a link token: another site learns our origin only.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  // Browsers ignore this over plain http, so it does nothing in development.
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
];
