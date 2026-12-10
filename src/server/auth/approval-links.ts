// No-login approval links (S43): minting, resolving, revoking, and deciding
// with one. A link grants exactly one request to exactly one client user and
// never creates a session. Its validity is checked again every time it is used.
// No Next.js imports; S44 builds the page at /approve/<token> on top of this.
import { approvalLinkState, isApprovalLinkToken } from "../../lib/approval-link";
import { isDecision } from "../../lib/approval-decision";
import { checkPortalComment } from "../../lib/portal";
import { forWorkspace, type ScopedData } from "../data";
import { findApprovalLink, identityDb, type IdentityDb } from "../identity";
import { can } from "../policy/permissions";
import type { ClientActor } from "../work/actor";
import {
  settleApproval,
  type DecideInput,
  type DecideOutcome,
} from "../work/client-approval";
import { insertComment } from "../work/comments";
import { holdVisibleTask } from "../work/tasks";
import { hashApprovalLinkToken } from "./approval-link-mint";

// Minting lives in approval-link-mint.ts (no import cycle with src/server/work).
export {
  approvalLinkSecret,
  approvalLinkUrl,
  hashApprovalLinkToken,
  mintApprovalLink,
} from "./approval-link-mint";

/**
 * Revokes every working link of a request. Closing a request (decided,
 * withdrawn, replaced) already does this in the database; this is for
 * revoking while it still waits.
 */
export async function revokeApprovalLinks(
  tx: ScopedData,
  approvalId: string,
): Promise<number> {
  return tx.approvalLinks.revoke(approvalId);
}

/** What a link leads to. Every kind of bad link gives the same answer. */
export type ApprovalLinkResolution =
  | { status: "invalid" }
  | {
      /** "decided": read-only; it was decided while this link still worked. */
      status: "valid" | "decided";
      workspaceId: string;
      approvalId: string;
      /** The recipient: the client user the link was sent to. */
      membershipId: string;
      clientId: string;
      /** The n of the task's short ID T-n. */
      taskNumber: number;
    };

const INVALID = { status: "invalid" } as const;

interface LinkOptions {
  db?: IdentityDb;
  now?: Date;
}

async function lookUp(
  token: unknown,
  client: IdentityDb,
  now: Date,
): Promise<{ linkId: string; found: ApprovalLinkResolution }> {
  const none = { linkId: "", found: INVALID };
  if (!isApprovalLinkToken(token)) return none;
  const link = await findApprovalLink(hashApprovalLinkToken(token), client);
  if (!link) return none;
  const data = forWorkspace({ workspaceId: link.workspaceId }, client);
  const scope = await data.approvalLinks.scope(
    link.approvalId,
    link.membershipId,
  );
  const status = approvalLinkState(link, scope, now);
  if (status === "invalid" || !scope?.task.clientId) return none;
  return {
    linkId: link.id,
    found: {
      status,
      workspaceId: link.workspaceId,
      approvalId: link.approvalId,
      membershipId: link.membershipId,
      clientId: scope.task.clientId,
      taskNumber: scope.task.number,
    },
  };
}

/** Reads a link without changing anything (a GET, a mail scanner, a preview). */
export async function resolveApprovalLink(
  token: unknown,
  { db, now = new Date() }: LinkOptions = {},
): Promise<ApprovalLinkResolution> {
  return (await lookUp(token, identityDb(db), now)).found;
}

export type LinkDecideOutcome =
  /** The link does not work (any more), whatever the reason. Nothing was changed. */
  | { status: "refused" }
  | Exclude<DecideOutcome, { status: "denied" }>;

export interface LinkDecideInput extends DecideInput {
  /** The request the page showed; refused if the link is for another one. */
  approvalId?: unknown;
}

/**
 * Decides the link's request as its recipient, recorded under their name with
 * decidedVia TOKEN: the same checks, writes and first-decision-wins rule as the
 * portal, all or nothing. Validity is checked again inside the transaction,
 * with the recipient, the task and the link locked. A decision marks the link
 * used, and the database revokes every link of the request.
 */
export async function decideByApprovalLink(
  token: unknown,
  input: unknown,
  { db, now = new Date() }: LinkOptions = {},
): Promise<LinkDecideOutcome> {
  const { decision, note, approvalId } = Object(input) as LinkDecideInput;
  if (!isDecision(decision)) throw new TypeError("Not a decision.");
  if (approvalId !== undefined && typeof approvalId !== "string") {
    throw new TypeError("Not a request.");
  }
  return underApprovalLink(
    token,
    approvalId,
    "approval.decide",
    { db, now },
    async (tx, actor, held, link) => {
      const outcome = await settleApproval(
        tx,
        actor,
        held,
        link.approvalId,
        { decision, note },
        "TOKEN",
      );
      if (outcome.status === "denied") return { status: "refused" };
      if (outcome.status === "ok") await tx.approvalLinks.markUsed(link.id);
      return outcome;
    },
  );
}

/**
 * Runs `run` as the link's recipient inside one transaction, once the link is
 * known to work: the recipient, the task and the link are locked and checked
 * again, so that a request closed a moment ago is refused. A link that does
 * not work (or a decided request: this is only for a waiting one) is refused.
 */
async function underApprovalLink<T>(
  token: unknown,
  approvalId: string | undefined,
  permission: "approval.decide" | "comment.post",
  { db, now = new Date() }: LinkOptions,
  run: (
    tx: ScopedData,
    actor: ClientActor,
    held: NonNullable<Awaited<ReturnType<typeof holdVisibleTask>>>,
    link: { id: string; approvalId: string },
  ) => Promise<T | { status: "refused" }>,
): Promise<T | { status: "refused" }> {
  const refused = { status: "refused" } as const;
  const client = identityDb(db);
  const { linkId, found } = await lookUp(token, client, now);
  if (found.status === "invalid") return refused;
  if (approvalId !== undefined && approvalId !== found.approvalId) {
    return refused;
  }
  const actor: ClientActor = {
    workspaceId: found.workspaceId,
    membershipId: found.membershipId,
    role: "CLIENT",
    clientId: found.clientId,
  };
  return forWorkspace(actor, client).transaction(async (tx) => {
    const held = await holdVisibleTask(actor, found.taskNumber, tx, "client");
    if (!held || !can(actor, permission, held.facts)) return refused;
    const link = await tx.approvalLinks.hold(linkId);
    if (!link || link.approvalId !== found.approvalId) return refused;
    const scope = await tx.approvalLinks.scope(link.approvalId, link.membershipId);
    const state = approvalLinkState(link, scope, now);
    if (
      state === "invalid" ||
      scope?.task.number !== found.taskNumber ||
      // A comment never reopens a request that was decided.
      (permission === "comment.post" && state !== "valid")
    ) {
      return refused;
    }
    return run(tx, actor, held, { id: link.id, approvalId: link.approvalId });
  });
}

export type LinkCommentOutcome =
  /** The link does not work (any more), whatever the reason. Nothing was written. */
  | { status: "refused" }
  | { status: "invalid"; error: string }
  | { status: "ok"; id: string };

/**
 * A comment from the link's recipient on the task, Shared, marked "by link".
 * It does not decide anything, and does not use the link up.
 */
export async function commentByApprovalLink(
  token: unknown,
  input: unknown,
  { db, now }: LinkOptions = {},
): Promise<LinkCommentOutcome> {
  const { body } = Object(input) as { body?: unknown };
  const checked = checkPortalComment(body);
  if (checked.status === "malformed") throw new TypeError("Not a comment.");
  return underApprovalLink(
    token,
    undefined,
    "comment.post",
    { db, now },
    async (tx, actor, held): Promise<LinkCommentOutcome> => {
      if (checked.status === "invalid") return checked;
      const id = await insertComment(tx, actor, held.task.id, {
        body: checked.value,
        visibility: "SHARED",
        mentionIds: [],
        viaLink: true,
      });
      return { status: "ok", id };
    },
  );
}
