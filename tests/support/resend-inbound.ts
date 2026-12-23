// What Resend sends and answers for a received email (E11 S97), in the shape of
// its documentation: https://resend.com/docs/webhooks/emails/received and
// https://resend.com/docs/api-reference/emails/retrieve-received-email
import { createHmac, randomBytes, randomUUID } from "node:crypto";

export const newSecret = () => `whsec_${randomBytes(24).toString("base64")}`;

/** The three headers of a signed webhook. */
export function signature(secret: string, body: string, at: Date = new Date()): Record<string, string> {
  const id = `msg_${randomBytes(6).toString("hex")}`;
  const seconds = Math.floor(at.getTime() / 1000);
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const value = createHmac("sha256", key).update(`${id}.${seconds}.${body}`).digest("base64");
  return { "svix-id": id, "svix-timestamp": String(seconds), "svix-signature": `v1,${value}` };
}

export interface TestFile {
  id: string;
  filename: string | null;
  size: number;
  content?: Uint8Array;
  /** Where the list says it is; its place at Resend unless told otherwise. */
  url?: string;
}

export const file = (filename: string | null, content: Uint8Array, over: Partial<TestFile> = {}): TestFile => ({
  id: randomUUID(),
  filename,
  size: content.byteLength,
  content,
  ...over,
});

export interface TestMail {
  id: string;
  /** Over the webhook's metadata. */
  data?: Record<string, unknown>;
  /** Over the answer with the content. */
  email?: Record<string, unknown>;
  to: string;
  from: string;
  files?: TestFile[];
}

const listed = ({ id, filename, size }: TestFile) => ({
  id,
  filename,
  content_type: "application/octet-stream",
  content_disposition: "attachment",
  content_id: null,
  size,
});

export const receivedEvent = ({ id, to, from, data, files = [] }: TestMail) => ({
  type: "email.received",
  created_at: "2026-12-23T10:00:01.126Z",
  data: {
    email_id: id,
    created_at: "2026-12-23T10:00:00.894Z",
    from,
    to: [to],
    bcc: [],
    cc: [],
    received_for: [],
    message_id: `<${id}@mail.example>`,
    subject: "Banner for the sale",
    attachments: files.map(listed),
    ...data,
  },
});

export const receivedEmail = ({ id, to, from, email, files = [] }: TestMail) => ({
  object: "email",
  id,
  to: [to],
  from,
  created_at: "2026-12-23T10:00:00.894Z",
  subject: "Banner for the sale",
  html: "<p>Please make it <strong>blue</strong>.</p>",
  html_format: "cid",
  text: null,
  headers: { from: `Dana Whitfield <${from}>`, "return-path": from, "mime-version": "1.0" },
  bcc: [],
  cc: [],
  reply_to: [],
  received_for: [],
  authentication: { spf: "pass", dkim: "pass", dmarc: "pass" },
  message_id: `<${id}@mail.example>`,
  raw: { download_url: "https://example.resend.com/receiving/raw/x?Signature=y", expires_at: "2026-12-23T11:00:00Z" },
  attachments: files.map(listed),
  ...email,
});

const API = "https://api.resend.com/emails/receiving/";
const place = (mail: TestMail, one: TestFile) =>
  one.url ?? `https://cdn.resend.app/${mail.id}/attachments/${one.id}?signature=sig-123`;

/** Stands in for `fetch`: Resend with this one mail in it. Any other address is an error. */
export const resendWith = (mail: TestMail) => async (input: unknown): Promise<Response> => {
  const url = String(input);
  if (url === `${API}${mail.id}?html_format=cid`) return Response.json(receivedEmail(mail));
  if (url === `${API}${mail.id}/attachments?limit=100`) {
    return Response.json({
      object: "list",
      has_more: false,
      data: (mail.files ?? []).map((one) => ({ ...listed(one), download_url: place(mail, one) })),
    });
  }
  const found = mail.files?.find((one) => place(mail, one) === url);
  if (found?.content) return new Response(Buffer.from(found.content));
  throw new TypeError(`The test asked for ${url}`);
};
