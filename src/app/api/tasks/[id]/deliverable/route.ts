// Receives one file as the whole request body, so that it can be limited while
// it streams in (server functions would buffer it, and stop at 1 MB).
import { appOrigin } from "@/server/auth/config";
import { getActor } from "@/server/auth/session";
import { MAX_FILE_BYTES } from "@/lib/deliverable";
import { logFailure } from "@/server/log";
import { uploadFile } from "@/server/work/deliverables";

const answer = (status: number, body: { status: string }) =>
  Response.json(body, { status });

const HTTP = { ok: 200, denied: 403, conflict: 409, invalid: 400, failed: 400 } as const;

function decoded(value: string | null): string | null {
  try {
    return value === null ? null : decodeURIComponent(value);
  } catch {
    return null;
  }
}

/**
 * Reads away what was not used, so that the sender gets the answer rather than
 * a reset connection. Only so much: after that the connection may drop.
 */
async function drain(body: ReadableStream<Uint8Array>) {
  let left = 2 * MAX_FILE_BYTES;
  try {
    for await (const chunk of body.values({ preventCancel: true })) {
      left -= chunk.byteLength;
      if (left < 0) break;
    }
  } catch {
    // The sender has gone.
  }
}

/**
 * The body as it is read: nothing is taken from the stream (which locks it)
 * until the first chunk is asked for, so that a refusal made before reading
 * can still drain it. Stopping early gives the stream back.
 */
async function* chunks(body: ReadableStream<Uint8Array>) {
  yield* body.values({ preventCancel: true });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { body } = request;
  // Whatever the answer, the sender must be able to read it, so an unread body
  // is drained first rather than left to reset the connection.
  const refuse = async (response: Response) => {
    if (body) await drain(body);
    return response;
  };
  const actor = await getActor();
  // CSRF protection. Browsers send Origin on every POST.
  if (request.headers.get("origin") !== appOrigin().origin) {
    return refuse(new Response("Forbidden", { status: 403 }));
  }
  if (!actor) return refuse(answer(401, { status: "signed-out" }));
  // The membership the page was rendered for, as for server functions.
  if (request.headers.get("x-screen") !== actor.membershipId) {
    return refuse(answer(409, { status: "stale" }));
  }
  const name = decoded(request.headers.get("x-file-name"));
  const length = request.headers.get("content-length");
  if (name === null || !body || !/^\d{1,15}$/.test(length ?? "")) {
    return refuse(answer(400, { status: "failed" }));
  }
  try {
    const outcome = await uploadFile(
      actor,
      (await params).id,
      {
        name,
        size: Number(length),
        content: chunks(body),
      },
      request.headers.get("x-replaces") ?? "",
    );
    if (outcome.status !== "ok") await drain(body);
    return answer(HTTP[outcome.status], outcome);
  } catch (error) {
    logFailure("upload-failed", error);
    await drain(body);
    return answer(500, { status: "failed" });
  }
}
