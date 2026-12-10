// The file of the version a no-login approval link asks about (S44). The token
// is checked on every request; a bad token, a request that is no longer
// waiting and a link-type version all answer the same 404. Images and PDFs may
// be shown in the page (?inline=1); every other type is only ever saved. Never
// sniffed, never cached, never sent on with a referrer.
import { Readable } from "node:stream";
import { attachment, inline } from "@/lib/content-disposition";
import { logFailure } from "@/server/log";
import { openLinkedFile } from "@/server/portal/link";

const HEADERS = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow, noarchive",
  "x-content-type-options": "nosniff",
};

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await params;
  let file;
  try {
    file = await openLinkedFile(token);
  } catch (error) {
    logFailure("approval-link-file-failed", error);
    return new Response("The file could not be read. Please try again.", {
      status: 500,
      headers: HEADERS,
    });
  }
  if (!file) return new Response("Not found", { status: 404, headers: HEADERS });
  const show =
    file.inline && new URL(request.url).searchParams.get("inline") === "1";
  return new Response(Readable.toWeb(file.content) as ReadableStream, {
    headers: {
      ...HEADERS,
      "content-type": file.contentType,
      "content-length": String(file.size),
      "content-disposition": show
        ? inline(file.fileName)
        : attachment(file.fileName),
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}

// Next would otherwise answer HEAD with GET, opening a file nobody reads.
export function HEAD(): Response {
  return new Response(null, { status: 405, headers: { allow: "GET" } });
}
