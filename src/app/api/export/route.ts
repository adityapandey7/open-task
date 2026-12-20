// Exports a view of the task list as a file (E09 S78; S79 adds `format=pdf` to
// the same route). The query is the one the Tasks page uses (filters, saved
// view, order), plus `format`. A GET that changes nothing, so no Origin check
// (a GET carries none); a request that a browser says is cross-site is refused.
// A client user is answered as for any address that does not exist; whoever may
// not export gets 403, as a small page when they opened the address in a tab.
import { attachment } from "@/lib/content-disposition";
import {
  capNotice,
  exportedAtText,
  exportFileName,
  FORMAT_FILES,
  parseExportFormat,
} from "@/lib/export-file";
import { getActor } from "@/server/auth/session";
import { csvStream, xlsxBuffer } from "@/server/export/write-file";
import { pdfBuffer } from "@/server/export/write-pdf";
import { logFailure } from "@/server/log";
import { mayExport, openExport } from "@/server/work/export";

const NO_STORE = { "cache-control": "no-store" } as const;

const plain = (status: number, text: string) =>
  new Response(text, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", ...NO_STORE },
  });

const DENIED_TEXT = "Only Admins and Managers can export a view.";

/** The page of the Denied mockup frame, for someone who opened the address in a tab. */
const deniedPage = () =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>No access to exports - Open Task</title><style>body{margin:0;background:#f6f7f5;color:#1c2826;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.5}main{max-width:560px;margin:48px 16px;padding:24px;background:#fff;border:1px solid #dde2de;border-radius:12px}h1{font-size:1.125rem;margin:0 0 4px}p{margin:0 0 12px;color:#52605c}a{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;border:1px solid #76837e;border-radius:6px;color:#1c2826;font-weight:600;text-decoration:none}a:focus-visible{outline:3px solid #1a5fd0;outline-offset:2px}@media(min-width:620px){main{margin:48px auto}}</style></head><body><main><h1>You do not have access to exports</h1><p>Only Admins and Managers can export a view. Ask an Admin if you need a copy of this list.</p><a href="/tasks">Back to Tasks</a></main></body></html>`,
    {
      status: 403,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE },
    },
  );

export async function GET(request: Request): Promise<Response> {
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return plain(403, "Forbidden");
  }
  const actor = await getActor();
  if (!actor) return plain(401, "Sign in to export.");
  if (actor.role === "CLIENT") return plain(404, "Not found");
  const wantsPage = (request.headers.get("accept") ?? "").includes("text/html");
  if (!mayExport(actor)) return wantsPage ? deniedPage() : plain(403, DENIED_TEXT);
  const params = new URL(request.url).searchParams;
  const format = parseExportFormat(params.get("format"));
  if (!format) return plain(400, "Unknown format.");
  try {
    const now = new Date();
    const opened = await openExport(actor, params, now);
    if (opened.status === "denied") {
      return wantsPage ? deniedPage() : plain(403, DENIED_TEXT);
    }
    const notice = opened.capped ? capNotice(opened.total) : null;
    const headers = {
      "content-type": FORMAT_FILES[format].contentType,
      "content-disposition": attachment(exportFileName(format, now)),
      "x-export-rows": String(opened.count),
      "x-content-type-options": "nosniff",
      ...NO_STORE,
    };
    if (format === "csv") {
      return new Response(await csvStream(opened.pages(), notice), { headers });
    }
    const file =
      format === "pdf"
        ? (
            await pdfBuffer(opened.pages(), {
              exportedAt: exportedAtText(now),
              count: opened.count,
              notice,
            })
          ).file
        : await xlsxBuffer(opened.pages(), notice);
    return new Response(new Uint8Array(file), {
      headers: { ...headers, "content-length": String(file.length) },
    });
  } catch (error) {
    logFailure("export-failed", error);
    return plain(500, "The export could not be made. Try again.");
  }
}
