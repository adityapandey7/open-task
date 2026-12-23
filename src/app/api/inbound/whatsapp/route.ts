// Inbound WhatsApp webhook (E10 S88). Needs `Authorization: Bearer $INBOUND_SECRET`,
// like the email one. Any request of the right shape answers 200 with an empty
// body, whatever the outcome, so a sender learns nothing about numbers or tasks.
// With WHATSAPP_PROVIDER=meta it is Meta's webhook instead (E11 S98): signed with
// the app's secret, and the bearer secret opens nothing.
import { isInboundAuthorized, readLimited } from "@/server/inbound/auth";
import { ingestWhatsApp } from "@/server/inbound/whatsapp";
import {
  fetchMetaMedia,
  handshakeAnswer,
  isSignedByMeta,
  readMetaPayload,
} from "@/server/inbound/whatsapp-meta";
import { createInboundWhatsAppProvider } from "@/server/inbound/whatsapp-provider";
import { logFailure } from "@/server/log";
import { recordReport } from "@/server/whatsapp";
import { MAX_WHATSAPP_BYTES } from "@/lib/whatsapp-reply";

const usesMeta = () => process.env.WHATSAPP_PROVIDER === "meta";

/** Meta's check of the address, made when it is entered in the App Dashboard. */
export async function GET(request: Request) {
  const answer = usesMeta() ? handshakeAnswer(new URL(request.url).searchParams) : null;
  if (answer === null) return Response.json({ error: "Forbidden" }, { status: 403 });
  return new Response(answer, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

export async function POST(request: Request) {
  if (usesMeta()) return receiveFromMeta(request);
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

async function receiveFromMeta(request: Request): Promise<Response> {
  const raw = await readLimited(request, MAX_WHATSAPP_BYTES);
  if (raw === null) return Response.json({ error: "Too large" }, { status: 400 });
  if (!isSignedByMeta(request.headers.get("x-hub-signature-256"), raw)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Bad request" }, { status: 400 });
  }
  const { messages, reports } = readMetaPayload(body, new Date());
  let failed = false;
  const attempt = async (work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      failed = true;
      logFailure("whatsapp-webhook-failed", error);
    }
  };
  for (const report of reports) await attempt(() => recordReport(report));
  // One after the other: a person's messages in the order they were sent.
  for (const { message, media } of messages) {
    await attempt(() =>
      ingestWhatsApp(
        message,
        media ? { fetchFiles: async () => [await fetchMetaMedia(media)] } : {},
      ),
    );
  }
  // After anything but a 200 Meta sends all of it again, for up to a week. What was
  // already taken in is a duplicate then, and does nothing.
  return new Response(null, { status: failed ? 500 : 200 });
}
