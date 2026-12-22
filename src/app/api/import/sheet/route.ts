// Reads one Google Sheet from its link (E09 S77). It is a route rather than a
// server action so that "Cancel" can drop the request: a read that was
// cancelled is not stored. The checks are the upload route's; a client user is
// answered as for any address that does not exist.
import { appOrigin } from "@/server/auth/config";
import { getActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import { sheetFetcher, type SheetFetcher } from "@/server/import/sheet-fetcher";
import { importGoogleSheet } from "@/server/work/imports";

const answer = (status: number, body: { status: string }) =>
  Response.json(body, { status });

/** A link is a few hundred characters; this is only to refuse a flood. */
const BODY_MAX = 8 * 1024;

export async function POST(request: Request): Promise<Response> {
  const actor = await getActor();
  // CSRF protection. Browsers send Origin on every POST.
  if (request.headers.get("origin") !== appOrigin().origin) {
    return new Response("Forbidden", { status: 403 });
  }
  if (!actor) return answer(401, { status: "signed-out" });
  if (actor.role === "CLIENT") return new Response("Not found", { status: 404 });
  if (request.headers.get("x-screen") !== actor.membershipId) {
    return answer(409, { status: "stale" });
  }
  const length = request.headers.get("content-length");
  if (!/^\d{1,6}$/.test(length ?? "") || Number(length) > BODY_MAX) {
    return answer(400, { status: "failed" });
  }
  let link: unknown;
  try {
    link = ((await request.json()) as { link?: unknown }).link;
  } catch {
    return answer(400, { status: "failed" });
  }
  try {
    const real = await sheetFetcher();
    // A read that was cancelled while Google answered stores nothing.
    const fetcher: SheetFetcher = {
      async fetchCsv(url) {
        const result = await real.fetchCsv(url);
        return request.signal.aborted ? { status: "unavailable" } : result;
      },
    };
    const outcome = await importGoogleSheet(actor, link, fetcher);
    if (outcome.status === "denied") return answer(403, outcome);
    if (outcome.status === "invalid" || outcome.status === "failed") {
      return Response.json(outcome, { status: 400 });
    }
    return Response.json(outcome);
  } catch (error) {
    logFailure("import-sheet-failed", error);
    return answer(500, { status: "failed" });
  }
}
