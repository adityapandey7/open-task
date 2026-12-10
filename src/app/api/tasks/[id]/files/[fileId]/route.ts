// Downloads a task's file. Who is asking, and whether they may see the task, is
// checked on every request. The file is only ever saved, never shown.
import { Readable } from "node:stream";
import { redirect } from "next/navigation";
import { attachment } from "@/lib/content-disposition";
import { getActor, SIGN_IN_REQUIRED_PATH } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import { openDownload } from "@/server/work/deliverables";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; fileId: string }> },
): Promise<Response> {
  const actor = await getActor();
  if (!actor) redirect(SIGN_IN_REQUIRED_PATH);
  const { id, fileId } = await params;
  let file;
  try {
    file = await openDownload(actor, id, fileId);
  } catch (error) {
    logFailure("download-failed", error);
    return new Response("The file could not be read. Please try again.", {
      status: 500,
    });
  }
  if (!file) {
    // Someone who opened the address gets the app's "Page not found", which no
    // other address claims. Nothing about the file is said either way.
    return request.headers.get("accept")?.includes("text/html")
      ? new Response(null, {
          status: 303,
          headers: { location: "/page-not-found" },
        })
      : new Response("Not found", { status: 404 });
  }
  return new Response(Readable.toWeb(file.content) as ReadableStream, {
    headers: {
      "content-type": file.contentType,
      "content-length": String(file.size),
      "content-disposition": attachment(file.fileName),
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
