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
import * as checklist from "@/server/work/checklist";
import * as clientApproval from "@/server/work/client-approval";
import * as comments from "@/server/work/comments";
import * as customValues from "@/server/work/custom-values";
import * as deliverables from "@/server/work/deliverables";
import * as emailReply from "@/server/work/email-reply";
import * as emailSource from "@/server/work/email-source";
import * as history from "@/server/work/history";
import * as notifications from "@/server/work/notifications";
import * as report from "@/server/work/report";
import * as subtasks from "@/server/work/subtasks";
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

// The checklist (E08 S63) holds its own list on the page, so none of these
// refreshes it: each returns the list as it is stored.
export async function loadChecklist(screen: unknown, key: unknown) {
  return asViewer(screen, async (actor) => {
    const view = await checklist.getChecklist(actor, key);
    return view
      ? ({ status: "ok", view } as const)
      : ({ status: "denied" } as const);
  });
}

export async function addChecklistItem(
  screen: unknown,
  key: unknown,
  text: unknown,
) {
  return asViewer(screen, (actor) =>
    checklist.addChecklistItem(actor, key, text),
  );
}

export async function tickChecklistItem(
  screen: unknown,
  key: unknown,
  id: unknown,
  ticked: unknown,
) {
  return asViewer(screen, (actor) =>
    checklist.tickChecklistItem(actor, key, id, ticked),
  );
}

export async function editChecklistItem(
  screen: unknown,
  key: unknown,
  id: unknown,
  text: unknown,
) {
  return asViewer(screen, (actor) =>
    checklist.editChecklistItem(actor, key, id, text),
  );
}

export async function removeChecklistItem(
  screen: unknown,
  key: unknown,
  id: unknown,
) {
  return asViewer(screen, (actor) =>
    checklist.removeChecklistItem(actor, key, id),
  );
}

export async function restoreChecklistItem(
  screen: unknown,
  key: unknown,
  removed: unknown,
) {
  return asViewer(screen, (actor) =>
    checklist.restoreChecklistItem(actor, key, removed),
  );
}

// Custom field values (E08 S69). The panel holds its own values: a read returns
// the card as it is stored, and a save returns the one value it stored.
export async function loadCustomPanel(screen: unknown, key: unknown) {
  return asViewer(screen, async (actor) => {
    const panel = await customValues.getCustomPanel(actor, key);
    return panel
      ? ({ status: "ok", panel } as const)
      : ({ status: "denied" } as const);
  });
}

export async function saveCustomValue(
  screen: unknown,
  key: unknown,
  fieldId: unknown,
  input: unknown,
) {
  return asViewer(screen, (actor) =>
    customValues.setCustomValue(actor, key, fieldId, input),
  );
}

// Subtasks (E08 S64). The panel holds its own list: a read returns it as it is
// stored, and an add also brings the page up to date (the side panel's count).
export async function loadSubtasks(screen: unknown, key: unknown) {
  return asViewer(screen, async (actor) => {
    const view = await subtasks.getSubtasks(actor, key);
    return view
      ? ({ status: "ok", view } as const)
      : ({ status: "denied" } as const);
  });
}

export async function addSubtask(
  screen: unknown,
  key: unknown,
  input: unknown,
) {
  return changing(screen, (actor) => subtasks.addSubtask(actor, key, input));
}

// A task an email made (E10 S82). The Source panel holds its own state: a read
// returns what is stored. Filing the task under a client also brings the page up
// to date (the banner and the badge go).
export async function loadEmailSource(screen: unknown, key: unknown) {
  return asViewer(screen, (actor) => emailSource.getEmailSource(actor, key));
}

export async function loadOriginalMessage(screen: unknown, key: unknown) {
  return asViewer(screen, (actor) => emailSource.getOriginal(actor, key));
}

export async function loadTriageForm(screen: unknown, key: unknown) {
  return asViewer(screen, (actor) => emailSource.getTriageForm(actor, key));
}

export async function saveTriageClient(
  screen: unknown,
  key: unknown,
  input: unknown,
) {
  return asViewer(screen, async (actor) => {
    const choice = (typeof input === "object" && input !== null ? input : {}) as {
      clientId?: unknown;
      version?: unknown;
      handOver?: unknown;
    };
    const result = await emailSource.setTriageClient(actor, key, {
      clientId: choice.clientId,
      version: choice.version,
      handOver: choice.handOver,
    });
    // After a conflict too: the page then shows what is really stored.
    if (result.status === "ok" || result.status === "conflict") refresh();
    return result;
  });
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

/**
 * `confirmOpenSubtasks` is sent only after the person confirmed the warning
 * dialog (E08 S64); without it, completing a parent with open subtasks saves
 * nothing and answers "open-subtasks" with the list (the page is left alone
 * for the dialog).
 */
export async function setTaskStatus(
  screen: unknown,
  key: unknown,
  statusId: unknown,
  version: unknown,
  confirmOpenSubtasks?: unknown,
) {
  return moving(
    screen,
    (actor) =>
      taskStatus.setStatus(actor, key, statusId, version, undefined, {
        confirmOpenSubtasks: confirmOpenSubtasks === true,
      }),
    ["open-subtasks"],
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

// A reported "Done" (E10 S86). Every outcome but a saved decision leaves the page
// as it is, for the dialog that explains it; closing the dialog refreshes.
const REPORT_KEEP = ["decided", "changed", "blocked", "open-subtasks", "invalid"];

export async function confirmTaskReport(
  screen: unknown,
  key: unknown,
  version: unknown,
  note: unknown,
  confirmOpenSubtasks?: unknown,
) {
  return moving(
    screen,
    (actor) =>
      report.confirmReport(actor, key, version, note, {
        confirmOpenSubtasks: confirmOpenSubtasks === true,
      }),
    REPORT_KEEP,
  );
}

export async function dismissTaskReport(
  screen: unknown,
  key: unknown,
  note: unknown,
) {
  return moving(screen, (actor) => report.dismissReport(actor, key, note), REPORT_KEEP);
}

/** Whether the report still waits, for a page left open. Read only. */
export async function loadReportState(screen: unknown, key: unknown) {
  return asViewer(screen, (actor) => report.getReportState(actor, key));
}

/** Closes the reporter's outcome notice: the notification it came from is marked read. */
export async function closeReportNotice(screen: unknown, id: unknown) {
  return asViewer(screen, async (actor) => ({
    status: (await notifications.readNotification(actor, id, new Date())) ? "ok" : "gone",
  }));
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

/** The original reply behind a History entry (E10 S85). */
export async function loadReply(screen: unknown, key: unknown, messageId: unknown) {
  return asViewer(screen, (actor) => emailReply.getReply(actor, key, messageId));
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
