// The rules of a no-login approval link (S43): its shape, how long it lasts and
// when it still works. Pure: the server reads the facts and applies these.

/** A link lasts this long unless the request closes or it is revoked first. */
export const APPROVAL_LINK_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/** 32 random bytes in lowercase hex. */
const TOKEN = /^[0-9a-f]{64}$/;

export function isApprovalLinkToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN.test(value);
}

export function approvalLinkExpiry(now: Date): Date {
  return new Date(now.getTime() + APPROVAL_LINK_DAYS * DAY_MS);
}

/** The stored link: when it ends and whether it was revoked. */
export interface LinkFacts {
  expiresAt: Date;
  revokedAt: Date | null;
}

/** The request, its task and the recipient, as they are now. */
export interface LinkScopeFacts {
  approval: {
    status: "PENDING" | "APPROVED" | "CHANGES_REQUESTED" | "SUPERSEDED";
    decidedAt: Date | null;
    shared: boolean;
  };
  task: { clientId: string | null; visibility: "INTERNAL" | "SHARED" };
  recipient: {
    role: string;
    clientId: string | null;
    deactivatedAt: Date | null;
  };
}

/**
 * - valid: the recipient may decide the request now.
 * - decided: the request was decided while this link still worked; it may show
 *   that, read-only, and never decide again.
 * - invalid: everything else, for any reason (unknown, expired, revoked,
 *   withdrawn, replaced, recipient deactivated or moved, task no longer shared).
 *   The reasons are never told apart.
 */
export type LinkState = "valid" | "decided" | "invalid";

export function approvalLinkState(
  link: LinkFacts | null,
  scope: LinkScopeFacts | null,
  now: Date,
): LinkState {
  if (!link || !scope) return "invalid";
  if (!(link.expiresAt.getTime() > now.getTime())) return "invalid";
  const { approval, task, recipient } = scope;
  if (
    recipient.role !== "CLIENT" ||
    recipient.deactivatedAt !== null ||
    task.clientId === null ||
    recipient.clientId !== task.clientId ||
    task.visibility !== "SHARED" ||
    !approval.shared
  ) {
    return "invalid";
  }
  if (approval.status === "PENDING") {
    return link.revokedAt === null ? "valid" : "invalid";
  }
  if (approval.status === "APPROVED" || approval.status === "CHANGES_REQUESTED") {
    // Closing the request revokes its links at the decision's own moment; a
    // link revoked before that was already dead when the decision came.
    const closedByDecision =
      link.revokedAt === null ||
      (approval.decidedAt !== null &&
        link.revokedAt.getTime() >= approval.decidedAt.getTime());
    return closedByDecision ? "decided" : "invalid";
  }
  return "invalid";
}
