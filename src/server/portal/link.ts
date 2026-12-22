// What the no-login approval page (S44) reads and writes. Everything here is
// asked with the link's token alone: it names one request and one recipient and
// nothing else, and a bad token, an expired or revoked one, a withdrawn or
// replaced request and a deactivated recipient all answer alike (null, or
// "refused"). Nothing is read for a person who is not a client user of that
// company. Every function here must be listed in ./registry.ts with a probe.
// No Next.js imports.
import { extensionOf, FILE_TYPES } from "../../lib/deliverable";
import { isInline } from "../../lib/portal-approvals";
import { momentWithZone } from "../../lib/dates";
import {
  commentByApprovalLink,
  decideByApprovalLink,
  resolveApprovalLink,
} from "../auth/approval-links";
import { forWorkspace } from "../data";
import { defaultStorage, type FileStorage } from "../storage";
import type { Db } from "../work/actor";
import { linkedApproval, type LinkedApproval } from "./serialise";

/**
 * The request a link leads to, with the recipient and company it is for. Null
 * for every link that does not work. A request already decided still answers
 * (read-only: `state` is then "approved" or "changes"); reading changes nothing,
 * so a mail scanner or preview bot opening it decides nothing.
 */
export async function getLinkedApproval(
  token: unknown,
  db?: Db,
  now?: Date,
): Promise<LinkedApproval | null> {
  const link = await resolveApprovalLink(token, { db, now });
  if (link.status === "invalid") return null;
  const view = await forWorkspace(
    { workspaceId: link.workspaceId },
    db,
  ).approvalLinks.view(link.approvalId, link.membershipId);
  return view && linkedApproval(view, link.membershipId);
}

export type LinkedDecideOutcome =
  /** The link does not work (any more). Nothing was changed. */
  | { status: "refused" }
  | { status: "invalid"; error: string }
  /** Someone at the company decided first. Nothing was changed. */
  | { status: "decided" }
  | { status: "ok"; result: "approved" | "changes" };

/**
 * Approve (the note is optional) or request changes (the note is required and
 * is also posted as a Shared comment) as the link's recipient, recorded "by
 * link". The first decision wins; a request withdrawn or replaced meanwhile is
 * refused like a bad link.
 */
export async function decideLinkedApproval(
  token: unknown,
  approvalId: unknown,
  input: unknown,
  db?: Db,
  now?: Date,
): Promise<LinkedDecideOutcome> {
  const { decision, note } = Object(input) as {
    decision?: unknown;
    note?: unknown;
  };
  if (typeof approvalId !== "string") throw new TypeError("Not a request.");
  const outcome = await decideByApprovalLink(
    token,
    { decision, note, approvalId },
    { db, now },
  );
  switch (outcome.status) {
    case "ok":
      return { status: "ok", result: outcome.result };
    case "invalid":
      return outcome;
    case "decided":
      return { status: "decided" };
    // Replaced, withdrawn and the rest: the page does not tell them apart.
    default:
      return { status: "refused" };
  }
}

export type LinkedCommentOutcome =
  | { status: "refused" }
  | { status: "invalid"; error: string }
  | { status: "ok"; comment: { body: string; at: string } };

/**
 * A plain-text comment for the team, as the link's recipient: Shared, marked
 * "by link", and it does not decide anything. Only while the request waits.
 */
export async function postLinkedComment(
  token: unknown,
  input: unknown,
  db?: Db,
  now?: Date,
): Promise<LinkedCommentOutcome> {
  const outcome = await commentByApprovalLink(token, input, { db, now });
  if (outcome.status !== "ok") return outcome;
  const link = await resolveApprovalLink(token, { db, now });
  if (link.status === "invalid") return { status: "refused" };
  const comment = await forWorkspace(
    { workspaceId: link.workspaceId },
    db,
  ).comments.get(outcome.id);
  return {
    status: "ok",
    comment: { body: comment.body, at: momentWithZone(comment.createdAt) },
  };
}

/**
 * The file of the version the link asks about, only while the request waits.
 * Null for a bad link, for a request that is decided, and for a link-type
 * version (which is never fetched).
 */
export async function openLinkedFile(
  token: unknown,
  db?: Db,
  storage: () => FileStorage = defaultStorage,
  now?: Date,
) {
  const link = await resolveApprovalLink(token, { db, now });
  if (link.status !== "valid") return null;
  const view = await forWorkspace(
    { workspaceId: link.workspaceId },
    db,
  ).approvalLinks.view(link.approvalId, link.membershipId);
  const file = view?.deliverable;
  if (!file || file.kind !== "FILE" || !file.storageKey || !file.fileName) {
    return null;
  }
  const extension = extensionOf(file.fileName);
  return {
    fileName: file.fileName,
    contentType: extension
      ? FILE_TYPES[extension].mime
      : "application/octet-stream",
    /** Whether the page may show it in place (an image or a PDF). */
    inline: isInline(file.fileName),
    ...(await storage().read(file.storageKey)),
  };
}
