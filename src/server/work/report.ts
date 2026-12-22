// Confirming or dismissing a reported "Done" (E10 S86). An emailed "Done" raises a
// flag on the task and closes nothing (S85); here a person decides. Every function
// checks the actor itself: the confirmer is an Admin or the Manager of the task's
// client, never the one who reported it, and a client user is denied like any
// staff task. Confirm moves the task to Completed through the same status code as
// every status change (version check, open-subtasks warning, the review rules),
// so it can never bypass them. No Next.js imports.
import { moment } from "../../lib/dates";
import {
  checkReportNote,
  confirmAbility,
  confirmers,
  DECISION_FIELD,
  mayDecideReport,
  namesWho,
  parseDecision,
  type ConfirmAbility,
  type ReportDecision,
} from "../../lib/report-confirm";
import { taskKey, taskNumber } from "../../lib/task";
import { forWorkspace, type ScopedData } from "../data";
import { can, scopeFor } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";
import { settleReport } from "./report-flag";
import { workspaceStatuses } from "./statuses";
import {
  applyStatus,
  couldDecideReview,
  type OpenSubtask,
} from "./task-status";
import { findVisibleTask, holdVisibleTask } from "./tasks";

const named = (person: { name: string | null; email: string }) =>
  person.name?.trim() || person.email;

const ROLE_WORDS = { ADMIN: "Admin", MANAGER: "Manager" } as const;

// ---- What the task page shows ----

/** What the banner on the task page needs beyond S85's: who may decide and what the buttons do. */
export interface ReportView {
  key: string;
  title: string;
  client: string | null;
  /** The task's version, sent back with Confirm. */
  version: number;
  statusName: string;
  /** The status Confirm moves the task to: the first Completed one. */
  doneName: string;
  ability: ConfirmAbility;
  /** The people who may decide, "Sam Okafor (Admin) or Elena Rossi (Manager)"; null for nobody. */
  who: string | null;
  /** Nobody (but the reporter) may decide: the banner says to invite an Admin. */
  nobody: boolean;
  /** The viewer may open the client's page (for the "nobody" links). */
  canOpenClient: boolean;
  clientId: string | null;
  /** The viewer is an Admin (the "nobody" links to People). */
  isAdmin: boolean;
  reporter: string;
  /** "21 Dec 2026, 23:50" */
  reportedAt: string;
  /** How the report came (E10 S88). */
  via: "email" | "WhatsApp";
  /** The message it came with, for "View reply"; null for who may not read it, and once it is removed. */
  messageId: string | null;
}

/** Null if the task is not flagged, or the viewer may not see it. */
export async function getReportView(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<ReportView | null> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found) return null;
  const { task, facts } = found;
  if (!task.reportedDone) return null;
  const reporterId = task.reportedDone.by.membershipId;
  const people = await data.members.people();
  const list = confirmers(people, task.client?.managerIds ?? [], reporterId);
  const names = [
    ...list.filter((person) => person.role === "MANAGER"),
    ...list.filter((person) => person.role === "ADMIN"),
  ].map(
    (person) =>
      `${named(person)} (${ROLE_WORDS[person.role as keyof typeof ROLE_WORDS]})`,
  );
  const mayDecide = can(actor, "approval.decide", facts);
  const awaitingClient =
    mayDecide &&
    (task.status.role === "CLIENT_REVIEW" || (await data.approvals.hasPending(task.id)));
  return {
    key: taskKey(task.number),
    title: task.title,
    client: task.client?.name ?? null,
    version: task.version,
    statusName: task.status.name,
    doneName:
      (await workspaceStatuses(data)).find((status) => status.category === "DONE")?.name ??
      "Completed",
    ability: confirmAbility({
      mayDecide,
      isReporter: reporterId === actor.membershipId,
      underReview: task.status.role === "REVIEW",
      couldDecideReview: couldDecideReview(actor, facts),
      awaitingClient,
    }),
    who: names.length > 0 ? namesWho(names) : null,
    nobody: names.length === 0,
    canOpenClient: can(actor, "client.view", facts),
    clientId: task.client?.id ?? null,
    isAdmin: actor.role === "ADMIN",
    reporter: named(task.reportedDone.by),
    reportedAt: moment(task.reportedDone.at),
    via: task.reportedDone.via === "WHATSAPP" ? "WhatsApp" : "email",
    messageId: await reportMessage(actor, found, data),
  };
}

/** The message that raised the flag, for those who may read replies (as `getReply`). */
async function reportMessage(
  actor: WorkActor,
  { task, facts }: NonNullable<Awaited<ReturnType<typeof findVisibleTask>>>,
  data: Pick<ScopedData, "activity" | "inboundMessages">,
): Promise<string | null> {
  const mayRead =
    actor.role === "ADMIN" ||
    facts.isTaskOwner === true ||
    (actor.role === "MANAGER" && facts.inAssignedClient === true);
  if (!mayRead || !can(actor, "task.viewHistory", facts)) return null;
  const id = (await data.activity.latestOf("task", task.id, "reportedDone"))?.sourceMessageId;
  if (!id) return null;
  const [reply] = await data.inboundMessages.repliesOf(task.id, [id]);
  return reply?.body ? id : null;
}

/** What happened to a report once it is no longer waiting. */
export interface Decided {
  result: ReportDecision;
  /** Who decided it; "Someone" when the entry is gone. */
  by: string;
  you: boolean;
  /** "22 Dec 2026, 14:42" */
  at: string;
  note: string | null;
  /** The task's status now. */
  statusName: string;
  version: number;
}

async function decidedOf(
  actor: WorkActor,
  data: Pick<ScopedData, "activity" | "members">,
  task: { id: string; version: number; status: { name: string } },
): Promise<Decided> {
  const entry = await data.activity.latestOf("task", task.id, DECISION_FIELD);
  const stored = entry ? parseDecision(entry.oldValue, entry.newValue) : null;
  const person = entry
    ? (await data.members.people()).find((one) => one.id === entry.actorId)
    : undefined;
  return {
    result: stored?.decision ?? "cleared",
    by: person ? named(person) : "Someone",
    you: entry?.actorId === actor.membershipId,
    at: entry ? moment(entry.createdAt) : "",
    note: stored?.note ?? null,
    statusName: task.status.name,
    version: task.version,
  };
}

/**
 * Whether the report is still waiting, for a page left open (E10 S86): the
 * viewer's refocus asks. `decided` says what happened if it is not.
 */
export type ReportState =
  | { status: "denied" }
  | { status: "waiting" }
  | { status: "gone"; decided: Decided };

export async function getReportState(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<ReportState> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found) return { status: "denied" };
  if (found.task.reportedDone) return { status: "waiting" };
  return { status: "gone", decided: await decidedOf(actor, data, found.task) };
}

/** The outcome notice a reporter sees until they close it (E10 S86). */
export interface ReportOutcome {
  /** The notification to mark read when the notice is closed. */
  id: string;
  result: "confirmed" | "dismissed";
  by: string;
  /** "22 Dec 2026, 14:45" */
  at: string;
  note: string | null;
  statusName: string;
  key: string;
}

/** The newest unread decision on the viewer's own report of this task; null if none. */
export async function getReportOutcome(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<ReportOutcome | null> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found) return null;
  const [line] = await data.notifications.unreadOn(
    actor.membershipId,
    found.task.id,
    "REPORT_DECIDED",
  );
  if (!line?.report) return null;
  return {
    id: line.id,
    result: line.report.decision,
    by: line.actor ? named(line.actor) : "Someone",
    at: moment(line.createdAt),
    note: line.report.note,
    statusName: found.task.status.name,
    key: taskKey(found.task.number),
  };
}

// ---- Deciding ----

export type DecideOutcome =
  /** No such task for this actor, or they may not decide it (a client, a Member, the reporter). */
  | { status: "denied" }
  /** The note is too long. Nothing was saved. */
  | { status: "invalid"; error: string }
  /** The report is no longer waiting: someone decided it, or the task was completed. */
  | ({ status: "decided" } & Decided)
  /** Confirm only: the task changed after the page was drawn; the report still waits. */
  | { status: "changed"; version: number; statusName: string; summary: string | null }
  /** Confirm only: it cannot be done now (the reason is said in words). */
  | { status: "blocked"; reason: "own-review" | "client" }
  /** Confirm only: subtasks are open; confirm again to complete anyway. */
  | { status: "open-subtasks"; open: OpenSubtask[] }
  | {
      status: "ok";
      result: "confirmed" | "dismissed";
      key: string;
      /** The status the task is in now. */
      name: string;
      reporter: string;
      openSubtasks?: number;
    };

interface Asked {
  number: number;
  note: ReturnType<typeof checkReportNote>;
}

function ask(actor: WorkActor, key: unknown, note: unknown): Asked | null {
  const checked = checkReportNote(note);
  const number = taskNumber(key);
  if (scopeFor(actor.role, "approval.decide") === "none" || number === null) return null;
  return { number, note: checked };
}

/**
 * Confirms the report: the task goes to the first Completed status through the
 * normal status change, and History and the reporter say who confirmed it. Under
 * review it needs someone who could decide the review, and approves it.
 */
export async function confirmReport(
  actor: WorkActor,
  key: unknown,
  version: unknown,
  note: unknown,
  options: { confirmOpenSubtasks?: boolean } = {},
  db?: Db,
): Promise<DecideOutcome> {
  if (typeof version !== "number" || !Number.isInteger(version)) {
    throw new TypeError("Not a version.");
  }
  const asked = ask(actor, key, note);
  if (!asked) return { status: "denied" };
  return forWorkspace(actor, db).transaction(async (tx): Promise<DecideOutcome> => {
    const held = await holdVisibleTask(actor, asked.number, tx);
    if (!held) return { status: "denied" };
    const { task } = held;
    const flag = await tx.tasks.report(task.id);
    const mayDecide = can(actor, "approval.decide", held.facts);
    // Anyone who may not decide learns nothing about the flag.
    if (!mayDecide || (flag && !mayDecideReport({ mayDecide, isReporter: flag.byId === actor.membershipId }))) {
      return { status: "denied" };
    }
    const statuses = await workspaceStatuses(tx);
    const from = statuses.find((status) => status.id === task.statusId);
    const current = { id: task.id, version: task.version, status: { name: from?.name ?? "" } };
    if (!flag) {
      return { status: "decided", ...(await decidedOf(actor, tx, current)) };
    }
    // Completed some other way, and the flag was left behind: it is cleared.
    if (from?.category === "DONE") {
      await settleReport(tx, actor.membershipId, task.id, "cleared");
      return { status: "decided", ...(await decidedOf(actor, tx, current)) };
    }
    if (from?.role === "CLIENT_REVIEW" || (await tx.approvals.hasPending(task.id))) {
      return { status: "blocked", reason: "client" };
    }
    if (asked.note.status === "invalid") return { status: "invalid", error: asked.note.error };
    if (task.version !== version) {
      const last = await tx.activity.latestOf("task", task.id, "status");
      const who = last
        ? (await tx.members.people()).find((person) => person.id === last.actorId)
        : undefined;
      return {
        status: "changed",
        version: task.version,
        statusName: from?.name ?? "",
        summary:
          // Without an old value it is the task's creation, which moved nothing.
          last?.oldValue && who
            ? `${named(who)} moved it from ${last.oldValue} to ${last.newValue ?? ""} at ${moment(last.createdAt)}.`
            : null,
      };
    }
    const to = statuses.find((status) => status.category === "DONE");
    if (!to) return { status: "changed", version: task.version, statusName: from?.name ?? "", summary: null };
    const moved = await applyStatus(actor, held, to.id, version, tx, {
      confirmOpenSubtasks: options.confirmOpenSubtasks === true,
      confirmReport: { note: asked.note.value },
    });
    switch (moved.status) {
      case "ok":
        return {
          status: "ok",
          result: "confirmed",
          key: taskKey(task.number),
          name: moved.name,
          reporter: await reporterName(tx, flag.byId),
          ...(moved.openSubtasks ? { openSubtasks: moved.openSubtasks } : {}),
        };
      case "review-pending":
        return { status: "blocked", reason: "own-review" };
      case "open-subtasks":
        return { status: "open-subtasks", open: moved.open };
      case "denied":
        return { status: "denied" };
      default:
        return {
          status: "changed",
          version: task.version,
          statusName: from?.name ?? "",
          summary: null,
        };
    }
  });
}

/** Dismisses the report: the flag goes and everything else stays as it is. */
export async function dismissReport(
  actor: WorkActor,
  key: unknown,
  note: unknown,
  db?: Db,
): Promise<DecideOutcome> {
  const asked = ask(actor, key, note);
  if (!asked) return { status: "denied" };
  return forWorkspace(actor, db).transaction(async (tx): Promise<DecideOutcome> => {
    const held = await holdVisibleTask(actor, asked.number, tx);
    if (!held) return { status: "denied" };
    const { task } = held;
    const flag = await tx.tasks.report(task.id);
    const mayDecide = can(actor, "approval.decide", held.facts);
    if (!mayDecide || (flag && !mayDecideReport({ mayDecide, isReporter: flag.byId === actor.membershipId }))) {
      return { status: "denied" };
    }
    const statuses = await workspaceStatuses(tx);
    const from = statuses.find((status) => status.id === task.statusId);
    const current = { id: task.id, version: task.version, status: { name: from?.name ?? "" } };
    if (!flag) return { status: "decided", ...(await decidedOf(actor, tx, current)) };
    if (asked.note.status === "invalid") return { status: "invalid", error: asked.note.error };
    const settled = await settleReport(tx, actor.membershipId, task.id, "dismissed", asked.note.value);
    if (!settled) return { status: "decided", ...(await decidedOf(actor, tx, current)) };
    return {
      status: "ok",
      result: "dismissed",
      key: taskKey(task.number),
      name: from?.name ?? "",
      reporter: await reporterName(tx, flag.byId),
    };
  });
}

async function reporterName(tx: Pick<ScopedData, "members">, id: string): Promise<string> {
  const person = (await tx.members.people()).find((one) => one.id === id);
  return person ? named(person) : "the reporter";
}
