// The error report of an import as a CSV download (E09 S76). A GET that changes
// nothing, so the browser may follow it as a link. A client user is answered as
// for any address that does not exist; whoever may not import is refused; another
// workspace's batch, an unknown id and a file not yet confirmed all read "not found".
import { getActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import { buildImportReport } from "@/server/work/import-run";

const plain = (status: number, text: string) =>
  new Response(text, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });

export async function GET(request: Request): Promise<Response> {
  const actor = await getActor();
  if (!actor) return plain(401, "Sign in to download this report.");
  if (actor.role === "CLIENT") return plain(404, "Not found");
  const batch = new URL(request.url).searchParams.get("batch");
  try {
    const report = await buildImportReport(actor, batch);
    if (report.status === "denied") return plain(403, "Only Admins and Managers can import.");
    if (report.status === "not-found") return plain(404, "Not found");
    return new Response(report.csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${report.fileName}"`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    logFailure("import-report-failed", error);
    return plain(500, "The report could not be made. Try again.");
  }
}
