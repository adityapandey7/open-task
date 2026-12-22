// Inbound WhatsApp webhook (E10 S88). Needs `Authorization: Bearer $INBOUND_SECRET`,
// like the email one. Any request of the right shape answers 200 with an empty
// body, whatever the outcome, so a sender learns nothing about numbers or tasks.
import { isInboundAuthorized, readLimited } from "@/server/inbound/auth";
import { ingestWhatsApp } from "@/server/inbound/whatsapp";
import { createInboundWhatsAppProvider } from "@/server/inbound/whatsapp-provider";
import { MAX_WHATSAPP_BYTES } from "@/lib/whatsapp-reply";

export async function POST(request: Request) {
  if (!isInboundAuthorized(request.headers.get("authorization"))) {
    return Response.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
    );
  }
  const raw = await readLimited(request, MAX_WHATSAPP_BYTES);
  if (raw === null) return Response.json({ error: "Too large" }, { status: 400 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Bad request" }, { status: 400 });
  }
  const message = createInboundWhatsAppProvider().normalise(body, new Date());
  if (!message) return Response.json({ error: "Bad request" }, { status: 400 });
  try {
    await ingestWhatsApp(message);
  } catch {
    // Nothing is said about why; the provider must not retry into a loop either.
  }
  return new Response(null, { status: 200 });
}
