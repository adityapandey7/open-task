// Inbound email webhook (E10 S81). Needs `Authorization: Bearer $INBOUND_SECRET`.
// Any request of the right shape answers 200 with an empty body, whatever the
// outcome, so a sender learns nothing about addresses or allow-lists.
import { MAX_EMAIL_BYTES } from "@/lib/inbound";
import { isInboundAuthorized, readLimited } from "@/server/inbound/auth";
import { ingest } from "@/server/inbound/ingest";
import { createInboundProvider } from "@/server/inbound/provider";

export async function POST(request: Request) {
  if (!isInboundAuthorized(request.headers.get("authorization"))) {
    return Response.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
    );
  }
  const raw = await readLimited(request, MAX_EMAIL_BYTES);
  if (raw === null) return Response.json({ error: "Too large" }, { status: 400 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Bad request" }, { status: 400 });
  }
  const message = createInboundProvider().normalise(body, new Date());
  if (!message) return Response.json({ error: "Bad request" }, { status: 400 });
  try {
    await ingest(message);
  } catch {
    // Nothing is said about why; the provider must not retry into a loop either.
  }
  return new Response(null, { status: 200 });
}
