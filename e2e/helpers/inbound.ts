// Posts a fake-provider email to POST /api/inbound/email with the bearer secret
// (E10 S81). Later stories use it to feed mail to the production build.
import type { APIRequestContext, APIResponse } from "@playwright/test";

/** The throwaway secret e2e/start-server.ts gives the server. */
export const E2E_INBOUND_SECRET = "e2e-inbound-secret-0123456789abcdef";

export interface FakeMail {
  to: string;
  from: string;
  subject?: string;
  text?: string;
  html?: string;
  messageId?: string;
  authenticated?: boolean;
  inReplyTo?: string;
  headers?: Record<string, string>;
  attachments?: { name: string; size?: number }[];
}

export function postInbound(
  request: APIRequestContext,
  mail: FakeMail | Record<string, unknown>,
  secret: string | null = E2E_INBOUND_SECRET,
): Promise<APIResponse> {
  return request.post("/api/inbound/email", {
    data: mail,
    headers: secret === null ? {} : { Authorization: `Bearer ${secret}` },
  });
}
