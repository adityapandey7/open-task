// Making no-login approval links (S43, used by S42 while sending). Kept apart
// from approval-links.ts, which decides through src/server/work, so that sending
// (also in src/server/work) can mint without an import cycle.
import { createHash, randomBytes } from "node:crypto";
import {
  approvalLinkExpiry,
  approvalLinkState,
} from "../../lib/approval-link";
import type { ScopedData } from "../data";
import { codedError } from "../log";
import { appOrigin, authSecret } from "./config";

/** APPROVAL_LINK_SECRET if set, else AUTH_SECRET; at least 32 characters. */
export function approvalLinkSecret(): string {
  const own = process.env.APPROVAL_LINK_SECRET;
  if (own === undefined || own === "") return authSecret();
  if (own.length < 32) {
    throw codedError(
      "APPROVAL_LINK_SECRET_INVALID",
      "APPROVAL_LINK_SECRET must be at least 32 characters, or empty.",
    );
  }
  return own;
}

/** What is stored for a token: SHA-256 of the token and the secret, in hex. */
export function hashApprovalLinkToken(
  token: string,
  secret: string = approvalLinkSecret(),
): string {
  return createHash("sha256").update(`${token}${secret}`).digest("hex");
}

/**
 * Makes a link for one client user to decide one waiting request, inside the
 * caller's transaction (S42 mints while sending). Returns the token, which is
 * not stored anywhere, or null if that person could not use it now. The link
 * lasts 14 days from `now`, unless `expiresAt` says otherwise (the reminder's
 * link ends with the request's own, 14 days after it was asked).
 */
export async function mintApprovalLink(
  tx: ScopedData,
  target: { approvalId: string; membershipId: string },
  now: Date = new Date(),
  expiresAt: Date = approvalLinkExpiry(now),
): Promise<string | null> {
  const scope = await tx.approvalLinks.scope(
    target.approvalId,
    target.membershipId,
  );
  if (approvalLinkState({ expiresAt, revokedAt: null }, scope, now) !== "valid") {
    return null;
  }
  const token = randomBytes(32).toString("hex");
  await tx.approvalLinks.create({
    approvalId: target.approvalId,
    membershipId: target.membershipId,
    tokenHash: hashApprovalLinkToken(token),
    expiresAt,
  });
  return token;
}

/**
 * The address a person opens to decide: the app's own origin (never a request
 * header) and the token in the path, not a query string.
 */
export function approvalLinkUrl(token: string): string {
  return new URL(`/approve/${token}`, appOrigin()).toString();
}
