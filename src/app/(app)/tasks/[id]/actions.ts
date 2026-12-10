"use server";

// As for the other task actions: the actor is read here, the work functions
// check what they may do, and `screen` is the membership the page was rendered
// for.
import { refresh } from "next/cache";
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import type { WorkActor } from "@/server/work/actor";
import * as approvalMessages from "@/server/work/approval-messages";
import * as approvalReminder from "@/server/work/approval-reminder";
import * as clientApproval from "@/server/work/client-approval";
import * as comments from "@/server/work/comments";
import * as deliverables from "@/server/work/deliverables";
import * as history from "@/server/work/history";
import * as taskStatus from "@/server/work/task-status";
import * as watchersTags from "@/server/work/watchers-tags";

async function asViewer<T>(
  screen: unknown,
  call: (actor: WorkActor) => Promise<T>,
) {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" } as const;
  try {
    return await call(actor);
  } catch (error) {
    logFailure("task-action-failed", error);
    return { status: "failed" } as const;
  }
}

/** A change to watchers or tags, with the page brought up to date. */
async function changing<T extends { status: string }>(
  screen: unknown,
  call: (actor: WorkActor) => Promise<T>,
) {
  return asViewer(screen, async (actor) => {
    const result = await call(actor);
    // Also after a refusal: the panel shows what is really stored.
    if (result.status !== "denied") refresh();
    return result;
  });
}

export async function addWatcher(
  screen: unknown,
  key: unknown,
  membershipId: unknown,
) {
  return changing(screen, (actor) =>
    watchersTags.addWatcher(actor, key, membershipId),
  );
}

export async function removeWatcher(
  screen: unknown,
  key: unknown,
  membershipId: unknown,
) {
  return changing(screen, (actor) =>
    watchersTags.removeWatcher(actor, key, membershipId),
  );
}

export async function addTag(screen: unknown, key: unknown, name: unknown) {
  return changing(screen, (actor) => watchersTags.addTag(actor, key, name));
}

export async function removeTag(screen: unknown, key: unknown, tagId: unknown) {
  return changing(screen, (actor) => watchersTags.removeTag(actor, key, tagId));
}

export async function saveDeliverableLink(
  screen: unknown,
  key: unknown,
  url: unknown,
  replaces: unknown,
) {
  return changing(screen, (actor) =>
    deliverables.saveLink(actor, key, url, replaces),
  );
}

export async function removeDeliverable(
  screen: unknown,
  key: unknown,
  id: unknown,
) {
  return changing(screen, (actor) =>
    deliverables.removeDeliverable(actor, key, id),
  );
}

/**
 * A status change, a sending for review or a decision. Also after a refusal
 * such as "changed": the page then shows what is really stored.
 */
async function moving<T extends { status: string }>(
  screen: unknown,
  call: (actor: WorkActor) => Promise<T>,
  /** Statuses that leave the page as it is, for a dialog that explains them. */
  keep: string[] = [],
) {
  return asViewer(screen, async (actor) => {
    const result = await call(actor);
    if (result.status !== "denied" && !keep.includes(result.status)) refresh();
    return result;
  });
}

export async function setTaskStatus(
  screen: unknown,
  key: unknown,
  statusId: unknown,
  version: unknown,
) {
  return moving(screen, (actor) =>
    taskStatus.setStatus(actor, key, statusId, version),
  );
}

export async function sendTaskForReview(
  screen: unknown,
  key: unknown,
  version: unknown,
) {
  return moving(screen, (actor) =>
    taskStatus.sendForReview(actor, key, version),
  );
}

export async function sendTaskToClient(
  screen: unknown,
  key: unknown,
  deliverableId: unknown,
) {
  return moving(screen, (actor) =>
    clientApproval.sendToClient(actor, key, deliverableId),
  );
}

/** The "Request sent" list. Read only: the page is not refreshed. */
export async function loadSentMessages(screen: unknown, key: unknown) {
  return asViewer(screen, async (actor) => {
    const view = await approvalMessages.getSentMessages(actor, key);
    return view ? ({ status: "ok", view } as const) : ({ status: "denied" } as const);
  });
}

/** The "Reminder" block of the Client approval panel (S46). Read only. */
export async function loadReminder(screen: unknown, key: unknown) {
  return asViewer(screen, async (actor) => {
    const view = await approvalReminder.getReminder(actor, key);
    return view ? ({ status: "ok", view } as const) : ({ status: "none" } as const);
  });
}

/** Retries one message, and returns the list as it is afterwards. */
export async function retrySentMessage(
  screen: unknown,
  key: unknown,
  messageId: unknown,
) {
  return asViewer(screen, async (actor) => {
    const outcome = await approvalMessages.retryApprovalMessage(
      actor,
      key,
      messageId,
    );
    const view =
      outcome.status === "denied"
        ? null
        : await approvalMessages.getSentMessages(actor, key);
    return { status: "done", outcome, view } as const;
  });
}

export async function withdrawTaskApproval(
  screen: unknown,
  key: unknown,
  approvalId: unknown,
) {
  return moving(screen, (actor) =>
    clientApproval.withdrawApproval(actor, key, approvalId),
  );
}

export async function decideTaskReview(
  screen: unknown,
  key: unknown,
  version: unknown,
  decision: unknown,
  note: unknown,
) {
  // "changed" is shown in the dialog; the page is refreshed when it closes.
  return moving(
    screen,
    (actor) => taskStatus.decideReview(actor, key, version, decision, note),
    ["changed"],
  );
}

export async function postComment(
  screen: unknown,
  key: unknown,
  input: unknown,
) {
  return asViewer(screen, (actor) => comments.postComment(actor, key, input));
}

export async function loadComments(
  screen: unknown,
  key: unknown,
  beforeId?: unknown,
) {
  return asViewer(screen, async (actor) => {
    const page = await comments.getComments(actor, key, beforeId);
    return page
      ? ({ status: "ok", page } as const)
      : ({ status: "denied" } as const);
  });
}

export async function loadHistory(
  screen: unknown,
  key: unknown,
  beforeId?: unknown,
) {
  return asViewer(screen, async (actor) => {
    const page = await history.getHistory(actor, key, beforeId);
    return page
      ? ({ status: "ok", page } as const)
      : ({ status: "denied" } as const);
  });
}
