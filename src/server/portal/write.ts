// What a client user may write in the portal: a comment on a Shared task of
// their own company, Shared by force. Every function here must be listed in
// ./registry.ts with a cross-client probe. No Next.js imports.
import { isDecision } from "../../lib/approval-decision";
import { checkPortalComment } from "../../lib/portal";
import { taskNumber } from "../../lib/task";
import { forWorkspace } from "../data";
import { can } from "../policy/permissions";
import type { Db, WorkActor } from "../work/actor";
import {
  settleApproval,
  type DecideInput,
  type DecideOutcome,
} from "../work/client-approval";
import { insertComment } from "../work/comments";
import { holdVisibleTask } from "../work/tasks";
import { clientScope } from "./scope";
import { portalComment, type PortalComment } from "./serialise";

export type PortalPostOutcome =
  /** No such Shared task for this client user (any more), or not a client user. */
  | { status: "denied" }
  | { status: "invalid"; error: string }
  | { status: "ok"; comment: PortalComment };

/**
 * Posts a plain-text comment on a Shared task of the actor's company. It is
 * always Shared (there is no choice and no mention), and the activity entry
 * says who posted, not what.
 */
export async function postPortalComment(
  actor: WorkActor,
  key: unknown,
  input: unknown,
  db?: Db,
): Promise<PortalPostOutcome> {
  const number = taskNumber(key);
  if (number === null || !clientScope(actor)) return { status: "denied" };
  const { body } = Object(input) as { body?: unknown };
  const checked = checkPortalComment(body);
  if (checked.status === "malformed") throw new TypeError("Not a comment.");

  const data = forWorkspace(actor, db);
  const posted = await data.transaction(async (tx) => {
    const held = await holdVisibleTask(actor, number, tx, "client");
    if (!held || !can(actor, "comment.post", held.facts)) {
      return { status: "denied" as const };
    }
    if (checked.status === "invalid") return checked;
    const id = await insertComment(tx, actor, held.task.id, {
      body: checked.value,
      visibility: "SHARED",
      mentionIds: [],
    });
    return { status: "posted" as const, id };
  });
  if (posted.status !== "posted") return posted;
  return {
    status: "ok",
    comment: portalComment(
      await data.comments.get(posted.id),
      actor.membershipId,
    ),
  };
}

/**
 * A client user decides a request of their own company on a Shared task:
 * approve (the note is optional) or request changes (a note is required, and
 * is posted as a Shared comment). Anyone at the company may decide; the first
 * decision wins and a later one is refused without changing anything. Denied
 * alike for another company's, another workspace's, Internal and made-up ids.
 */
export async function decidePortalApproval(
  actor: WorkActor,
  key: unknown,
  approvalId: unknown,
  input: unknown,
  db?: Db,
): Promise<DecideOutcome> {
  const number = taskNumber(key);
  if (number === null || !clientScope(actor)) return { status: "denied" };
  const { decision, note } = Object(input) as DecideInput;
  if (!isDecision(decision) || typeof approvalId !== "string") {
    throw new TypeError("Not a decision.");
  }
  return forWorkspace(actor, db).transaction(
    async (tx): Promise<DecideOutcome> => {
      const held = await holdVisibleTask(actor, number, tx, "client");
      if (!held || !can(actor, "approval.decide", held.facts)) {
        return { status: "denied" };
      }
      return settleApproval(tx, actor, held, approvalId, { decision, note });
    },
  );
}
