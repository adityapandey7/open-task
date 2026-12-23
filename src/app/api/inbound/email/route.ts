// Inbound email webhook (E10 S81). The fake provider needs `Authorization: Bearer
// $INBOUND_SECRET`; Resend signs with RESEND_INBOUND_WEBHOOK_SECRET (E11 S97).
// Any request of the right shape answers 200 with an empty body, whatever the
// outcome, so a sender learns nothing about addresses or allow-lists. Only a
// failure of ours is a 503 to Resend, which then sends the same event again:
// 7 more times within about 28 hours.
// https://resend.com/docs/webhooks/retries-and-replays
import { MAX_EMAIL_BYTES } from "@/lib/inbound";
import { isSignedByResend } from "@/server/email/resend";
import { isInboundAuthorized, readLimited } from "@/server/inbound/auth";
import { ingest } from "@/server/inbound/ingest";
import { createInboundProvider } from "@/server/inbound/provider";
import { logFailure } from "@/server/log";

export async function POST(request: Request) {
  const resend = process.env.INBOUND_PROVIDER === "resend";
  if (!resend && !isInboundAuthorized(request.headers.get("authorization"))) {
    return Response.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
    );
  }
  const raw = await readLimited(request, MAX_EMAIL_BYTES);
  if (raw === null) return Response.json({ error: "Too large" }, { status: 400 });
  // Never undefined: that would mean the secret of the other webhook.
  const secret = process.env.RESEND_INBOUND_WEBHOOK_SECRET ?? "";
  if (resend && !isSignedByResend(request.headers, raw, secret)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Bad request" }, { status: 400 });
  }
  const provider = createInboundProvider();
  try {
    const messages = await provider.receive(body, new Date());
    if (!messages) return Response.json({ error: "Bad request" }, { status: 400 });
    for (const message of messages) await ingest(message);
  } catch (error) {
    // Nothing is said about why. What was recorded before the failure is a
    // duplicate the next time, so it is not done twice.
    if (resend) {
      logFailure("inbound-email-failed", error);
      return Response.json({ error: "Try again later" }, { status: 503 });
    }
  }
  return new Response(null, { status: 200 });
}
