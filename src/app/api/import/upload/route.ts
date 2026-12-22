// Receives one spreadsheet as the whole request body (E09 S74), so that it can
// be limited while it streams in, as the deliverable route does. A client user
// is answered as for any address that does not exist.
import { appOrigin } from "@/server/auth/config";
import { getActor } from "@/server/auth/session";
import { IMPORT_MAX_BYTES } from "@/lib/import-file";
import { logFailure } from "@/server/log";
import { uploadImportFile } from "@/server/work/imports";

const answer = (status: number, body: { status: string }) =>
  Response.json(body, { status });

function decoded(value: string | null): string | null {
  try {
    return value === null ? null : decodeURIComponent(value);
  } catch {
    return null;
  }
}

/** Reads away what was not used, so that the sender gets the answer. */
async function drain(body: ReadableStream<Uint8Array> | null) {
  if (!body) return;
  let left = 2 * IMPORT_MAX_BYTES;
  try {
    for await (const chunk of body.values({ preventCancel: true })) {
      left -= chunk.byteLength;
      if (left < 0) break;
    }
  } catch {
    // The sender has gone.
  }
}

async function* chunks(body: ReadableStream<Uint8Array> | null) {
  if (body) yield* body.values({ preventCancel: true });
}

export async function POST(request: Request): Promise<Response> {
  const { body } = request;
  const refuse = async (response: Response) => {
    await drain(body);
    return response;
  };
  const actor = await getActor();
  // CSRF protection. Browsers send Origin on every POST.
  if (request.headers.get("origin") !== appOrigin().origin) {
    return refuse(new Response("Forbidden", { status: 403 }));
  }
  if (!actor) return refuse(answer(401, { status: "signed-out" }));
  // No import route exists for a client user.
  if (actor.role === "CLIENT") {
    return refuse(new Response("Not found", { status: 404 }));
  }
  // The membership the page was rendered for, as for server functions.
  if (request.headers.get("x-screen") !== actor.membershipId) {
    return refuse(answer(409, { status: "stale" }));
  }
  const name = decoded(request.headers.get("x-file-name"));
  const length = request.headers.get("content-length");
  if (name === null || !/^\d{1,15}$/.test(length ?? "")) {
    return refuse(answer(400, { status: "failed" }));
  }
  try {
    const outcome = await uploadImportFile(actor, {
      name,
      size: Number(length),
      content: chunks(body),
    });
    if (outcome.status === "denied") {
      await drain(body);
      return answer(403, outcome);
    }
    if (outcome.status === "invalid" || outcome.status === "failed") {
      await drain(body);
      return Response.json(outcome, { status: 400 });
    }
    return Response.json(outcome);
  } catch (error) {
    logFailure("import-upload-failed", error);
    await drain(body);
    return answer(500, { status: "failed" });
  }
}
