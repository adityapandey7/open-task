// A shared version's file, for the client portal (S36). Who is asking, their
// company, and that the task is Shared and the version was shared is checked on
// every request. Images and PDFs may be shown in the page (?inline=1); every
// other type is only ever saved. Never sniffed, never cached.
import { Readable } from "node:stream";
import { redirect } from "next/navigation";
import { attachment, inline } from "@/lib/content-disposition";
import { getActor, SIGN_IN_REQUIRED_PATH } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import { openPortalFile } from "@/server/portal/files";
import { requireClientActor } from "@/server/portal/scope";

const notFound = (request: Request) =>
  // Someone who opened the address gets the app's "Page not found". Nothing
  // about the file is said either way.
  request.headers.get("accept")?.includes("text/html")
    ? new Response(null, {
        status: 303,
        headers: { location: "/page-not-found" },
      })
    : new Response("Not found", { status: 404 });

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; fileId: string }> },
): Promise<Response> {
  const actor = await getActor();
  if (!actor) redirect(SIGN_IN_REQUIRED_PATH);
  try {
    requireClientActor(actor);
  } catch {
    // The team has its own file route; this one is the client's alone.
    return notFound(request);
  }
  const { id, fileId } = await params;
  let file;
  try {
    file = await openPortalFile(actor, id, fileId);
  } catch (error) {
    logFailure("portal-download-failed", error);
    return new Response("The file could not be read. Please try again.", {
      status: 500,
    });
  }
  if (!file) return notFound(request);
  const show = file.inline && new URL(request.url).searchParams.get("inline") === "1";
  return new Response(Readable.toWeb(file.content) as ReadableStream, {
    headers: {
      "content-type": file.contentType,
      "content-length": String(file.size),
      "content-disposition": show
        ? inline(file.fileName)
        : attachment(file.fileName),
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, no-store",
    },
  });
}

// Next would otherwise answer HEAD with GET, opening a file nobody reads.
export function HEAD(): Response {
  return new Response(null, { status: 405, headers: { allow: "GET" } });
}
