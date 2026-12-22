// Confirming or dismissing a reported "Done" (E10 S86). Pure: no I/O.
//
// An emailed "Done" raises a flag on the task (S85) and closes nothing. A person
// decides: an Admin or the Manager of the task's client, never the one who
// reported it. This file holds the rules that need no database: who may, what
// the buttons offer, how a decision is written to History and how the two
// notifications are keyed and worded.

/** The longest note a decision can carry (characters). */
export const NOTE_MAX = 1000;

export type ReportDecision = "confirmed" | "dismissed" | "cleared";

// ---- Who may decide ----

export interface DecideFacts {
  /** The role table lets the viewer decide approvals on this task (Admin, or the client's Manager). */
  mayDecide: boolean;
  /** The viewer is the one who reported it done. */
  isReporter: boolean;
}

/** An Admin or the client's Manager, and never the reporter. The server asks this first. */
export const mayDecideReport = ({ mayDecide, isReporter }: DecideFacts) =>
  mayDecide && !isReporter;

export interface ConfirmFacts extends DecideFacts {
  /** The task is Under review (the review status). */
  underReview: boolean;
  /** The viewer could decide that review (an Admin, or a Manager who does not own the task). */
  couldDecideReview: boolean;
  /** The task waits for the client's decision (client-review status). */
  awaitingClient: boolean;
}

export const CONFIRM_LABEL = "Confirm and complete";
export const APPROVE_LABEL = "Confirm and approve";
export const OWN_REVIEW_REASON = "Confirm is off: you cannot approve your own task.";
export const CLIENT_WAIT_REASON =
  "Confirm is off: this task is waiting for the client's decision.";

export type ConfirmAbility =
  /** The viewer may not decide: no buttons. */
  | { kind: "none" }
  | {
      kind: "buttons";
      /** The primary button; "Confirm and approve" also approves the review. */
      label: string;
      approves: boolean;
      /** Why Confirm is off; null when it works. Dismiss always works. */
      off: string | null;
    };

export function confirmAbility(facts: ConfirmFacts): ConfirmAbility {
  if (!mayDecideReport(facts)) return { kind: "none" };
  const approves = facts.underReview;
  return {
    kind: "buttons",
    label: approves ? APPROVE_LABEL : CONFIRM_LABEL,
    approves,
    off: facts.awaitingClient
      ? CLIENT_WAIT_REASON
      : approves && !facts.couldDecideReview
        ? OWN_REVIEW_REASON
        : null,
  };
}

/**
 * The people who may decide a report on a task of this client: every active
 * Admin and the client's Managers, never the reporter. The role table stays the
 * judge of an actual decision; this is who is told and who is named.
 */
export function confirmers<
  P extends { id: string; role: string; deactivatedAt: Date | null },
>(people: readonly P[], managerIds: readonly string[], reporterId: string): P[] {
  return people.filter(
    (person) =>
      person.deactivatedAt === null &&
      person.id !== reporterId &&
      (person.role === "ADMIN" ||
        (person.role === "MANAGER" && managerIds.includes(person.id))),
  );
}

/**
 * Who can decide, as a sentence part: "Sam Okafor (Admin)", "Sam Okafor (Admin)
 * or Elena Rossi (Manager)", and at most three names then "and 2 more".
 */
export function namesWho(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length <= 3) {
    return names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
  }
  return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
}

// ---- The note ----

export type NoteCheck =
  | { status: "ok"; value: string | null }
  | { status: "invalid"; error: string };

/** An optional note; empty is none. Anything that is not text is a bug, not an input error. */
export function checkReportNote(input: unknown): NoteCheck {
  if (input === undefined || input === null) return { status: "ok", value: null };
  if (typeof input !== "string" || input.includes("\0")) {
    throw new TypeError("Not a note.");
  }
  const text = input.trim();
  if (text === "") return { status: "ok", value: null };
  const length = [...text].length;
  if (length > NOTE_MAX) {
    return {
      status: "invalid",
      error: `Use ${NOTE_MAX.toLocaleString("en-US")} characters or fewer. This note is ${length.toLocaleString("en-US")}.`,
    };
  }
  return { status: "ok", value: text };
}

// ---- What History stores ----

/** The activity field of a decision (and of "Report cleared"). */
export const DECISION_FIELD = "reportDecision";

export interface StoredDecision {
  decision: ReportDecision;
  /** The membership that reported it done. */
  reporterId: string;
  /** When the reported "Done" was raised. */
  reportedAt: Date;
  note: string | null;
}

/** old: "<reporter>|<time in ms>", new: "confirmed", "dismissed:<note>" or "cleared". */
export function decisionValues(entry: StoredDecision): {
  oldValue: string;
  newValue: string;
} {
  return {
    oldValue: `${entry.reporterId}|${entry.reportedAt.getTime()}`,
    newValue: entry.note ? `${entry.decision}:${entry.note}` : entry.decision,
  };
}

export function parseDecision(
  oldValue: string | null,
  newValue: string | null,
): StoredDecision | null {
  if (oldValue === null || newValue === null) return null;
  const at = oldValue.lastIndexOf("|");
  const ms = Number(oldValue.slice(at + 1));
  const colon = newValue.indexOf(":");
  const decision = colon === -1 ? newValue : newValue.slice(0, colon);
  if (at < 1 || !Number.isFinite(ms)) return null;
  if (decision !== "confirmed" && decision !== "dismissed" && decision !== "cleared") {
    return null;
  }
  return {
    decision,
    reporterId: oldValue.slice(0, at),
    reportedAt: new Date(ms),
    note: colon === -1 ? null : newValue.slice(colon + 1),
  };
}

/** "Sam Okafor confirmed report from Priya Nair", as History words it. */
export function decisionWords(decision: ReportDecision): string {
  switch (decision) {
    case "confirmed":
      return "confirmed report from";
    case "dismissed":
      return "dismissed report from";
    case "cleared":
      return "Report from";
  }
}

// ---- The two notifications ----

/** One per task, person and report time: a repeat "Done" while the flag is up adds none. */
export const reportArrivedKey = (
  taskId: string,
  reportedAt: Date,
  via: "EMAIL" | "WHATSAPP" = "EMAIL",
) => `report:${taskId}:${reportedAt.getTime()}${via === "WHATSAPP" ? ":wa" : ""}`;

/** True when the report that a notification is about came by WhatsApp (E10 S88). */
export const reportKeyIsWhatsApp = (dedupeKey: string) =>
  /^report:[^:]+:\d+:wa$/.test(dedupeKey);
export const reportDecidedKey = (taskId: string, reportedAt: Date) =>
  `report-decided:${taskId}:${reportedAt.getTime()}`;

/** The report time a notification's key ends with. */
export function reportedAtOfKey(dedupeKey: string): Date | null {
  const ms = Number(/^report(?:-decided)?:[^:]+:(\d+)(?::wa)?$/.exec(dedupeKey)?.[1]);
  return Number.isFinite(ms) && ms > 0 ? new Date(ms) : null;
}
