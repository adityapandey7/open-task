// What an emailed reply does to a task (E10 S85). Pure: no I/O. A reply can only
// move the due date later, raise "Reported done" or become an Internal comment.
// It never closes, deletes or reassigns a task: no value below can mean that.
import { newLines, type ReplyIntent } from "./reply-parser";
import { checkComment, COMMENT_MAX_LENGTH } from "./task-activity";

const MS_DAY = 24 * 60 * 60 * 1000;

/** What is known about the task and the sender, read by the server. */
export interface ReplyFacts {
  /** The sender may change this task's dates (its owner, or staff with edit rights). */
  mayEdit: boolean;
  /** The task is in a Done status. */
  closed: boolean;
  /** Midnight UTC of the current due date; null when it has none. */
  dueDate: Date | null;
  /** "Reported done" is already raised. */
  alreadyReported: boolean;
}

export type ReplyAction =
  | { kind: "extend"; days: number; to: Date }
  | { kind: "report" }
  /** The flag is up already: nothing changes, the reply is kept. */
  | { kind: "reportAgain" }
  | { kind: "comment" }
  /** A WhatsApp photo with no words: only the file is added (E10 S89). */
  | { kind: "filesOnly" }
  | { kind: "refused"; reason: "no_rights" | "closed" };

/** Calendar days after a day, counted from the current due date (not from today). */
export const addDays = (day: Date, days: number) => new Date(day.getTime() + days * MS_DAY);

export function decideReply(intent: ReplyIntent, facts: ReplyFacts): ReplyAction {
  // Whatever the reply says, someone who may not edit changes nothing.
  if (!facts.mayEdit) return { kind: "refused", reason: "no_rights" };
  // A finished task is not re-dated, flagged or commented on by email.
  if (facts.closed) return { kind: "refused", reason: "closed" };
  if (intent.kind === "extend") {
    // "N more days" of nothing: a task with no due date has nothing to move.
    if (facts.dueDate === null) return { kind: "comment" };
    return { kind: "extend", days: intent.days, to: addDays(facts.dueDate, intent.days) };
  }
  if (intent.kind === "completion") {
    return facts.alreadyReported ? { kind: "reportAgain" } : { kind: "report" };
  }
  return { kind: "comment" };
}

// ---- What is stored about a handled reply (InboundMessage.reason) ----

export const REPLY_REASONS = {
  done: "reply_done",
  doneAgain: "reply_done_again",
  comment: "reply_comment",
  noRights: "reply_no_rights",
  closed: "reply_closed",
  /** A WhatsApp photo with no caption: only the file was added (E10 S89). */
  photoOnly: "wa_photo_stored",
} as const;

export const dueReason = (days: number) => `reply_due:${days}`;

/** The reason code of a decided reply. */
export function reasonOf(action: ReplyAction): string {
  switch (action.kind) {
    case "extend":
      return dueReason(action.days);
    case "report":
      return REPLY_REASONS.done;
    case "reportAgain":
      return REPLY_REASONS.doneAgain;
    case "comment":
      return REPLY_REASONS.comment;
    case "filesOnly":
      return REPLY_REASONS.photoOnly;
    case "refused":
      return action.reason === "closed" ? REPLY_REASONS.closed : REPLY_REASONS.noRights;
  }
}

/** True for the two reasons of a reply that changed nothing. */
export const isRefusedReason = (reason: string | null) =>
  reason === REPLY_REASONS.noRights || reason === REPLY_REASONS.closed;

/** "Due date +2 days", "Reported done", "Internal comment"; null for a refused reply. */
export function readAs(reason: string | null): string | null {
  if (reason === null) return null;
  const due = /^reply_due:(\d+)$/.exec(reason);
  if (due) return `Due date +${due[1]} ${due[1] === "1" ? "day" : "days"}`;
  if (reason === REPLY_REASONS.done || reason === REPLY_REASONS.doneAgain) return "Reported done";
  if (reason === REPLY_REASONS.comment) return "Internal comment";
  if (reason === REPLY_REASONS.photoOnly) return "Photo added";
  return null;
}

// ---- Words ----

/**
 * The text of the Internal comment an unclear reply becomes: its new lines (quoted
 * mail and signature left out), at most the comment limit. Never empty.
 */
export function commentText(raw: string): string {
  const text = newLines(raw).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const checked = checkComment(text === "" ? "(no text)" : text);
  if (checked.status === "ok") return checked.value;
  return [...(text || "(no text)")].slice(0, COMMENT_MAX_LENGTH).join("").trim();
}

/** The History line of a reply that changed nothing (field `emailReply`). */
export const NOT_APPLIED_WORDS = {
  no_rights: "Email reply not applied: sender cannot edit this task",
  closed: "Email reply not applied: task already completed",
} as const;

/** A reply is cut in History after this many characters ("Show more"). */
export const QUOTE_CUT = 600;
