// Resend's webhook (E11 S96): tells that an email it had accepted did not arrive.
// Signed with RESEND_WEBHOOK_SECRET. Whether the email is known is never said.
import { recordUndelivered } from "@/server/email";
import { isSignedByResend, undeliveredEvent } from "@/server/email/resend";
import { readLimited } from "@/server/inbound/auth";

/** An event names one email and one reason. */
const MAX_BYTES = 256 * 1024;

export async function POST(request: Request) {
  const raw = await readLimited(request, MAX_BYTES);
  if (raw === null) return Response.json({ error: "Too large" }, { status: 400 });
  if (!isSignedByResend(request.headers, raw)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  let event: unknown;
  try {
    event = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Bad request" }, { status: 400 });
  }
  const undelivered = undeliveredEvent(event);
  // A database failure is not caught: Resend tries again after a 500.
  if (undelivered) await recordUndelivered(undelivered);
  return new Response(null, { status: 200 });
}
