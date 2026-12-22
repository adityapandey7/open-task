// The three events that tell someone something (E07 S58, and S60 for the
// instant email and WhatsApp): a task is given to them, they are mentioned, or
// an approval on their task is decided. Each takes the transaction of the
// action that caused it, so a rolled-back action tells nobody, and uses the
// once-only key of its source (see `told`) so that a retry or a second runner
// stores, and so sends, nothing more. No Next.js imports.
import { told } from "../../lib/notification";
import { reportArrivedKey, reportDecidedKey } from "../../lib/report-confirm";
import type { Visibility } from "../data";
import { notify, type NotifyData, type NotifyResult } from "./index";

/** The data the helpers use: the caller's transaction. */
type Tx = NotifyData;

/**
 * `version` is the task's version after the change that gave it to `ownerId`
 * (a new task is at 0). The person who acted is never told.
 */
export function notifyAssigned(
  tx: Tx,
  event: {
    taskId: string;
    ownerId: string;
    actorId: string;
    version: number;
    now?: Date;
  },
): Promise<NotifyResult> {
  return notify(tx, {
    ...told({ kind: "assigned", ...event }),
    taskId: event.taskId,
    actorId: event.actorId,
    now: event.now ?? new Date(),
    instant: { kind: "assigned" },
  });
}

/** Everyone named in a comment who may read it; never the author. */
export function notifyMentioned(
  tx: Tx,
  event: {
    taskId: string;
    commentId: string;
    actorId: string;
    mentionIds: string[];
    visibility: Visibility;
    /** The comment as written; only the email quotes it. */
    body: string;
    now?: Date;
  },
): Promise<NotifyResult> {
  return notify(tx, {
    ...told({ kind: "mentioned", ...event }),
    taskId: event.taskId,
    actorId: event.actorId,
    commentVisibility: event.visibility,
    now: event.now ?? new Date(),
    instant: { kind: "mentioned", comment: event.body },
  });
}

/**
 * The confirmers hear that an emailed "Done" waits for them (E10 S86). One
 * notification per task, person and report time, so a repeat "Done" while the
 * flag is up tells nobody twice and a new report after a dismiss tells again.
 * In the app only: no email or WhatsApp copy.
 */
export function notifyReportArrived(
  tx: Tx,
  event: {
    taskId: string;
    reporterId: string;
    confirmerIds: string[];
    reportedAt: Date;
    /** How the report came; the notice says so. Email when not given. */
    via?: "EMAIL" | "WHATSAPP";
    now?: Date;
  },
): Promise<NotifyResult> {
  return notify(tx, {
    event: "REPORT_ARRIVED",
    taskId: event.taskId,
    actorId: event.reporterId,
    recipientIds: event.confirmerIds,
    keyFor: () => reportArrivedKey(event.taskId, event.reportedAt, event.via),
    now: event.now ?? new Date(),
  });
}

/** The reporter hears how their report was decided; the one who decided is not told. */
export function notifyReportDecided(
  tx: Tx,
  event: {
    taskId: string;
    reporterId: string;
    deciderId: string;
    reportedAt: Date;
    now?: Date;
  },
): Promise<NotifyResult> {
  return notify(tx, {
    event: "REPORT_DECIDED",
    taskId: event.taskId,
    actorId: event.deciderId,
    recipientIds: [event.reporterId],
    keyFor: () => reportDecidedKey(event.taskId, event.reportedAt),
    now: event.now ?? new Date(),
  });
}

/**
 * The task's owner hears how a client's request was decided, whoever decided
 * it (the client, or a team member for them). Deciding your own task's request
 * is your own action: no notice.
 */
export function notifyDecided(
  tx: Tx,
  event: {
    taskId: string;
    ownerId: string;
    approvalId: string;
    /** Who decided it: a client user or a team member. */
    actorId: string;
    /** What was decided, and about which file; the note only for changes. */
    outcome: "approved" | "changes";
    file: string;
    version: number;
    note: string | null;
    now?: Date;
  },
): Promise<NotifyResult> {
  return notify(tx, {
    ...told({ kind: "decided", ...event }),
    taskId: event.taskId,
    actorId: event.actorId,
    now: event.now ?? new Date(),
    instant: {
      kind: "decided",
      outcome: event.outcome,
      file: event.file,
      version: event.version,
      note: event.note,
    },
  });
}
