// The download of a workspace export (E11 S91). A GET that changes nothing. It
// checks, on every request, that the visitor is signed in as an Admin of the
// workspace that owns the export, and that the link has not expired. Every
// refusal (not an Admin, another workspace, unknown id, expired, file gone) is
// the same plain "not available" page with status 404, so the address cannot be
// used to learn whether an export exists. Someone who is not signed in is sent
// to sign in first.
import { Readable } from "node:stream";
import { attachment } from "@/lib/content-disposition";
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import { openWorkspaceDownload } from "@/server/work/workspace-export";

const NO_STORE = { "cache-control": "no-store" } as const;

/** The page of the Link denied mockup frame. */
const unavailable = () =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>This download is not available - Open Task</title><style>body{margin:0;background:#f6f7f5;color:#1c2826;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.5}main{max-width:560px;margin:48px 16px;padding:24px;text-align:center}h1{font-size:1.5rem;line-height:1.25;margin:0 0 8px}p{margin:0 0 16px;color:#52605c}a{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;border:1px solid #1f6b58;border-radius:6px;background:#1f6b58;color:#fff;font-weight:600;text-decoration:none}a:focus-visible{outline:3px solid #1a5fd0;outline-offset:2px}@media(min-width:620px){main{margin:48px auto}}</style></head><body><main><h1>This download is not available</h1><p>The link may have expired (links last 24 hours), or you may not have access to it. Admins can request a new export from Settings.</p><a href="/settings/export">Go to Export settings</a></main></body></html>`,
    {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE },
    },
  );

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (request.headers.get("sec-fetch-site") === "cross-site") return unavailable();
  const actor = await requireActor();
  const { id } = await params;
  try {
    const opened = await openWorkspaceDownload(actor, id);
    if (opened.status !== "ok") return unavailable();
    return new Response(Readable.toWeb(opened.content) as ReadableStream<Uint8Array>, {
      headers: {
        "content-type": "application/zip",
        "content-disposition": attachment(opened.fileName),
        "content-length": String(opened.size),
        "x-content-type-options": "nosniff",
        ...NO_STORE,
      },
    });
  } catch (error) {
    logFailure("workspace-export-download-failed", error);
    return unavailable();
  }
}
