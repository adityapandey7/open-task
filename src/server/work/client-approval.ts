// Sending a task to the client for approval, and withdrawing the request (S35).
// Every function checks the actor itself (approval.send: an Admin or a Manager
// assigned to the task's client). They write through the same path and lock
// order as an edit (workspace, then membership, then task) and log what
// changed. Sending also queues the client's email and WhatsApp messages in the
// same transaction and delivers them after it commits (S42). No Next.js imports.
import {
  changesTarget,
  checkDecisionNote,
  isDecision,
  postApprovalTarget,
  transition,
} from "../../lib/approval-decision";
import { localDay, localWeekdayDay, moment } from "../../lib/dates";
import { sizeLabel } from "../../lib/deliverable";
import { fileLabelOf } from "../../lib/instant-message";
import { latestRequest } from "../../lib/deliverable-versions";
import { taskNumber } from "../../lib/task";
import {
  forWorkspace,
  NotFoundError,
  type DecisionChannel,
  type DeliverableRow,
  type ScopedData,
  type StatusRecord,
} from "../data";
import { notifyDecided } from "../notify/events";
import { can, scopeFor } from "../policy/permissions";
import { changesBetween, recordChanges, type Change } from "./activity";
import type { Db, WorkActor } from "./actor";
import {
  deliverRequest,
  queueRequest,
  type Delivery,
  type QueuedRequest,
  type RequestDeps,
} from "./approval-messages";
import { insertComment } from "./comments";
import { statusWithRole, workspaceStatuses } from "./statuses";
import { settleReport } from "./report-flag";
import { couldDecideReview } from "./task-status";
import {
  findVisibleTask,
  holdVisibleTask,
  orNull,
  type HeldTask,
} from "./tasks";

/**
 * Why a task cannot be sent, in the order they are told when several apply:
 * already waiting, no client, no deliverable, no active client user, and no
 * status with the client-review role.
 */
export type SendBlock =
  | "pending"
  | "no-client"
  | "no-deliverable"
  | "no-users"
  | "no-status";

/** What the person is asked to confirm and the panel shows. */
export interface ClientApprovalView {
  /** The task's client company. */
  client: { id: string; name: string } | null;
  /** Offer Send to client and Withdraw: an Admin or the client's Manager. */
  mayAct: boolean;
  /** Why sending is not possible; null if it is. Only for those who may act. */
  block: SendBlock | null;
  /** The status the task moves to on sending. */
  waitingName: string | null;
  /** The newest deliverable version, which is what would be sent. */
  latest: {
    id: string;
    version: number;
    label: string;
    size: string | null;
    /** S134: the sender's name if it arrived by WhatsApp and was never shared. */
    whatsappFrom: string | null;
  } | null;
  /**
   * Active client users and whether they also get WhatsApp (they opted in;
   * never the number). Only for those who may act.
   */
  recipients: { id: string; name: string; email: string; whatsapp: boolean }[];
  /**
   * The latest request, whatever its state, for the "what was sent" list. Only
   * for those who may act; the list itself is loaded separately.
   */
  latestRequestId: string | null;
  /**
   * Whether the panel carries the "Reminder" block (S46): the latest request was
   * sent with messages, and the viewer may act. The block loads separately.
   */
  reminder: boolean;
  /**
   * The latest request when it was withdrawn or replaced and nothing waits, for
   * the panel that says why no reminder was sent. Only with a Reminder block.
   */
  closed: {
    kind: "withdrawn" | "replaced";
    /**
     * "Withdrawn by Rahul Verma on Thu 10 Dec", without the name when the
     * History entry is out of reach; or "Replaced by version 4 on Thu 10 Dec".
     */
    status: string;
    version: number;
    label: string;
    sentBy: string;
    sentAt: string;
  } | null;
  /** The request waiting for the client, if any. */
  pending: {
    id: string;
    version: number;
    label: string;
    /** "9 Dec" */
    since: string;
    sentBy: string;
    /** "Wed 9 Dec" */
    sentOn: string;
    /** The status withdrawing moves the task to; null if it stays put. */
    returnsTo: string | null;
  } | null;
  /** The latest request, once the client decided it (and none waits). */
  decided: {
    result: "approved" | "changes";
    by: string;
    /** Decided from a no-login link (S44): shown as "by link". */
    byLink: boolean;
    /** "9 Dec 2026, 15:35" */
    at: string;
    note: string | null;
    version: number;
    label: string;
    sentBy: string;
    sentAt: string;
    /** The status the decision moved the task to, if it is still there. */
    movedTo: string | null;
  } | null;
}

const named = (person: { name: string | null; email: string }) =>
  person.name?.trim() || person.email;

const labelOf = (row: DeliverableRow) =>
  row.kind === "LINK" ? new URL(row.url!).host : row.fileName!;

/** Where withdrawing puts the task back: what it was, else an active status. */
export function returnStatus(
  statuses: readonly StatusRecord[],
  beforeId: string | null,
): StatusRecord | null {
  const usable = statuses.filter((status) => status.role !== "CLIENT_REVIEW");
  return (
    usable.find((status) => status.id === beforeId) ??
    usable.find((status) => status.category === "ACTIVE") ??
    usable[0] ??
    null
  );
}

/** Null if the actor may not see the task. */
export async function getClientApproval(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<ClientApprovalView | null> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found) return null;
  const { task, facts } = found;
  const mayAct = can(actor, "approval.send", facts);
  const statuses = await workspaceStatuses(data);
  const latest = await data.deliverables.find(task.id);
  const pending = await data.approvals.pending(task.id);
  const waiting = statusWithRole(statuses, "CLIENT_REVIEW");
  const people = await data.members.people();
  const nameOf = (id: string) => {
    const person = people.find((one) => one.id === id);
    return person ? named(person) : "Someone";
  };
  const users =
    mayAct && task.client
      ? (await data.members.requestRecipients(task.client.id))
          .filter((user) => user.deactivatedAt === null)
          .map((user) => ({
            id: user.id,
            name: named(user),
            email: user.email,
            whatsapp: user.whatsapp,
          }))
      : [];
  const [newest] = mayAct ? await data.approvals.onTask(task.id) : [];
  // A request made before messages existed has no reminder to describe.
  const reminder =
    mayAct && newest
      ? (await data.approvalMessages.listFor(newest.id, ["REQUEST"])).length > 0
      : false;

  let block: SendBlock | null = null;
  if (mayAct) {
    if (pending) block = "pending";
    else if (!task.client) block = "no-client";
    else if (!latest) block = "no-deliverable";
    else if (users.length === 0) block = "no-users";
    else if (!waiting) block = "no-status";
  }

  let pendingView: ClientApprovalView["pending"] = null;
  if (pending) {
    const sent = await orNull(
      data.deliverables.version(task.id, pending.deliverableId),
    );
    const back =
      task.status.role === "CLIENT_REVIEW"
        ? returnStatus(statuses, pending.statusBeforeId)
        : null;
    pendingView = {
      id: pending.id,
      version: sent?.version ?? 0,
      label: sent ? labelOf(sent) : "",
      since: localDay(pending.requestedAt),
      sentBy: nameOf(pending.requestedById),
      sentOn: localWeekdayDay(pending.requestedAt),
      returnsTo: back?.name ?? null,
    };
  }
  let decided: ClientApprovalView["decided"] = null;
  const settled = pending
    ? null
    : latestRequest(await data.approvals.onTask(task.id));
  if (
    settled &&
    (settled.status === "APPROVED" || settled.status === "CHANGES_REQUESTED")
  ) {
    const approved = settled.status === "APPROVED";
    const sent = await orNull(
      data.deliverables.version(task.id, settled.deliverableId),
    );
    const target = approved
      ? postApprovalTarget(
          statuses,
          (await data.workspace.get()).postApprovalStatusId,
        )
      : changesTarget(statuses);
    decided = {
      result: approved ? "approved" : "changes",
      by: settled.decidedBy
        ? `${named(settled.decidedBy)}${
            settled.decidedBy.role === "CLIENT" && task.client
              ? ` (${task.client.name})`
              : ""
          }`
        : "Someone",
      byLink: settled.decidedVia === "TOKEN",
      at: settled.decidedAt ? moment(settled.decidedAt) : "",
      note: settled.note,
      version: sent?.version ?? 0,
      label: sent ? labelOf(sent) : "",
      sentBy: named(settled.requestedBy),
      sentAt: moment(settled.requestedAt),
      movedTo:
        target && target.name === task.status.name ? target.name : null,
    };
  }
  let closed: ClientApprovalView["closed"] = null;
  if (reminder && settled && settled.status === "SUPERSEDED") {
    const sent = await orNull(
      data.deliverables.version(task.id, settled.deliverableId),
    );
    const replaced = settled.supersededByVersion !== null;
    let status = replaced
      ? `Replaced by version ${settled.supersededByVersion}`
      : "Withdrawn";
    if (!replaced) {
      const entry = (await data.activity.listFor("task", task.id, { take: 60 })).find(
        (one) =>
          one.field === "approval" &&
          one.newValue?.startsWith("withdrawn:") &&
          one.createdAt >= settled.requestedAt,
      );
      if (entry) status += ` by ${nameOf(entry.actorId)}`;
    }
    if (settled.settledAt) status += ` on ${localWeekdayDay(settled.settledAt)}`;
    closed = {
      kind: replaced ? "replaced" : "withdrawn",
      status,
      version: sent?.version ?? 0,
      label: sent ? labelOf(sent) : "",
      sentBy: named(settled.requestedBy),
      sentAt: moment(settled.requestedAt),
    };
  }
  return {
    client: task.client && { id: task.client.id, name: task.client.name },
    decided,
    reminder,
    closed,
    mayAct,
    block,
    waitingName: waiting?.name ?? null,
    latest: latest && {
      id: latest.id,
      version: latest.version,
      label: labelOf(latest),
      size: latest.size === null ? null : sizeLabel(latest.size),
      // S134: who sent it, when it came by WhatsApp and the client never saw it.
      whatsappFrom:
        // Only a WhatsApp photo or file records its message on a version (S89).
        mayAct && latest.sourceMessageId && !latest.sharedAt
          ? nameOf(latest.addedById)
          : null,
    },
    recipients: users,
    latestRequestId: newest?.id ?? null,
    pending: pendingView,
  };
}

export type SendOutcome =
  /** No such task for this actor (any more), or they may not send it. */
  | { status: "denied" }
  /** It cannot be sent now. Nothing was changed. */
  | { status: "blocked"; reason: SendBlock }
  /**
   * What was confirmed is no longer the newest version. Nothing was shared.
   * `by` is who added the newer one.
   */
  | { status: "changed"; latest: { version: number; by: string } | null }
  | {
      status: "ok";
      client: string;
      version: number;
      name: string;
      /** How the messages went, once delivery was tried after the commit. */
      delivery: Delivery;
    };

/** What the transaction decided, before anything is delivered. */
type Sent =
  | Exclude<SendOutcome, { status: "ok" }>
  | {
      status: "ok";
      client: string;
      version: number;
      name: string;
      queued: QueuedRequest;
    };

/**
 * Shares the task and its newest deliverable version with its client company,
 * asks for approval and moves the task to the client-review status: all or
 * nothing. `deliverableId` is the version the person confirmed; if another one
 * has been added since, nothing is shared.
 *
 * The same transaction makes one link per active client user, queues their
 * email (and WhatsApp for those who opted in) and the one reminder. Delivery
 * is tried only after the commit, so a send that rolls back messages nobody.
 */
export async function sendToClient(
  actor: WorkActor,
  key: unknown,
  deliverableId: unknown,
  db?: Db,
  deps: RequestDeps = {},
): Promise<SendOutcome> {
  const number = taskNumber(key);
  if (typeof deliverableId !== "string") throw new TypeError("Not a version.");
  if (number === null || scopeFor(actor.role, "approval.send") === "none") {
    return { status: "denied" };
  }
  const sent = await forWorkspace(actor, db).transaction(
    async (tx): Promise<Sent> => {
      const held = await holdVisibleTask(actor, number, tx);
      if (!held || !can(actor, "approval.send", held.facts)) {
        return { status: "denied" };
      }
      const { task } = held;
      if (await tx.approvals.pending(task.id)) {
        return { status: "blocked", reason: "pending" };
      }
      if (task.clientId === null) {
        return { status: "blocked", reason: "no-client" };
      }
      const latest = await tx.deliverables.find(task.id);
      if (!latest) return { status: "blocked", reason: "no-deliverable" };
      if (latest.id !== deliverableId) {
        const people = await tx.members.people();
        const by = people.find((person) => person.id === latest.addedById);
        return {
          status: "changed",
          latest: { version: latest.version, by: by ? named(by) : "Someone" },
        };
      }
      // Their access is locked until this ends, so that the last one cannot be
      // deactivated meanwhile.
      const users = (await tx.members.clientUsers(task.clientId)).sort((a, b) =>
        a.id < b.id ? -1 : 1,
      );
      const activeIds = new Set<string>();
      for (const user of users) {
        if (user.deactivatedAt !== null) continue;
        const now = await tx.members.hold(user.id);
        if (now && now.deactivatedAt === null) activeIds.add(user.id);
      }
      if (activeIds.size === 0) return { status: "blocked", reason: "no-users" };

      const statuses = await workspaceStatuses(tx);
      const to = statusWithRole(statuses, "CLIENT_REVIEW");
      if (!to) return { status: "blocked", reason: "no-status" };
      const from = statuses.find((status) => status.id === task.statusId);

      const changes: Change[] =
        task.visibility === "SHARED"
          ? []
          : [{ field: "visibility", oldValue: task.visibility, newValue: "SHARED" }];
      changes.push(
        ...changesBetween({ status: from?.name ?? "" }, { status: to.name }),
        { field: "approval", oldValue: null, newValue: `sent:${latest.version}` },
      );
      const saved = await tx.tasks.update(task.id, task.version, {
        ...task,
        statusId: to.id,
        visibility: "SHARED",
      });
      if (!saved) return { status: "changed", latest: null };
      await tx.deliverables.markShared(latest.id);
      const request = await tx.approvals.create({
        taskId: task.id,
        deliverableId: latest.id,
        requestedById: actor.membershipId,
        statusBeforeId: from?.id ?? null,
      });
      await recordChanges(
        tx,
        { actorId: actor.membershipId, source: "APP" },
        { entityType: "task", entityId: task.id },
        changes,
      );
      const client = await tx.clients.get(task.clientId);
      const queued = await queueRequest(
        tx,
        {
          approvalId: request.id,
          clientId: task.clientId,
          company: client.name,
          agency: (await tx.workspace.get()).name,
          taskTitle: task.title,
          version: latest.version,
          activeIds,
        },
        deps.now ?? new Date(),
      );
      return {
        status: "ok",
        client: client.name,
        version: latest.version,
        name: to.name,
        queued,
      };
    },
  );
  if (sent.status !== "ok") return sent;
  const { queued, ...ok } = sent;
  return { ...ok, delivery: await deliverRequest(queued, db, deps) };
}

export type WithdrawOutcome =
  | { status: "denied" }
  /** The request is no longer waiting. Nothing was changed. */
  | { status: "changed" }
  /** `name` is the status the task went back to; null if it stayed put. */
  | { status: "ok"; name: string | null };

/**
 * Closes the request that waits for the client. The task stays Shared and, if
 * it is still in the client-review status, returns to the status it had before.
 */
export async function withdrawApproval(
  actor: WorkActor,
  key: unknown,
  approvalId: unknown,
  db?: Db,
): Promise<WithdrawOutcome> {
  const number = taskNumber(key);
  if (typeof approvalId !== "string") throw new TypeError("Not a request.");
  if (number === null || scopeFor(actor.role, "approval.send") === "none") {
    return { status: "denied" };
  }
  return forWorkspace(actor, db).transaction(
    async (tx): Promise<WithdrawOutcome> => {
      const held = await holdVisibleTask(actor, number, tx);
      if (!held || !can(actor, "approval.send", held.facts)) {
        return { status: "denied" };
      }
      const { task } = held;
      const pending = await tx.approvals.pending(task.id);
      if (!pending || pending.id !== approvalId) return { status: "changed" };
      if (!(await tx.approvals.withdraw(pending.id))) {
        return { status: "changed" };
      }
      const sent = await orNull(
        tx.deliverables.version(task.id, pending.deliverableId),
      );
      const statuses = await workspaceStatuses(tx);
      const from = statuses.find((status) => status.id === task.statusId);
      const back =
        from?.role === "CLIENT_REVIEW"
          ? returnStatus(statuses, pending.statusBeforeId)
          : null;
      const changes: Change[] = back
        ? changesBetween({ status: from?.name ?? "" }, { status: back.name })
        : [];
      changes.push({
        field: "approval",
        oldValue: null,
        newValue: `withdrawn:${sent?.version ?? 0}`,
      });
      if (back) {
        const saved = await tx.tasks.update(task.id, task.version, {
          ...task,
          statusId: back.id,
        });
        if (!saved) return { status: "changed" };
      }
      await recordChanges(
        tx,
        { actorId: actor.membershipId, source: "APP" },
        { entityType: "task", entityId: task.id },
        changes,
      );
      return { status: "ok", name: back?.name ?? null };
    },
  );
}

export type DecideOutcome =
  /** No such request for this actor (any more), or they may not decide it. */
  | { status: "denied" }
  /** The note was refused. Nothing was changed. */
  | { status: "invalid"; error: string }
  /** Someone already decided it. Nothing was changed. */
  | {
      status: "decided";
      result: "approved" | "changes";
      by: string;
      you: boolean;
      at: string;
    }
  /** A newer version took its place. Nothing was changed. */
  | {
      status: "replaced";
      version: number;
      latest: { version: number; by: string; at: string } | null;
    }
  /** It no longer waits, for another reason (withdrawn). Nothing was changed. */
  | { status: "gone" }
  | {
      status: "ok";
      result: "approved" | "changes";
      version: number;
      /** The status the task moved to; null if it stayed put. */
      name: string | null;
    };

/** A name only, never an email address: this reaches client users. */
const nameOnly = (person: { name: string | null }) =>
  person.name?.trim() || "Team member";

export interface DecideInput {
  decision: unknown;
  note?: unknown;
}

/**
 * Decides a request on a task the caller already holds and has checked the
 * actor may decide (see `decideApproval` and the portal's function): closes it
 * with who and when, moves the task, posts a Request-changes note as a Shared
 * comment and logs both, all or nothing. Nothing is written for a request that
 * no longer waits. Not for actors: it takes the held task from its caller.
 * `via` is how the decision arrived: the portal, or a no-login link (S43).
 */
export async function settleApproval(
  tx: ScopedData,
  actor: WorkActor,
  held: HeldTask,
  approvalId: unknown,
  input: DecideInput,
  via: DecisionChannel = "PORTAL",
): Promise<DecideOutcome> {
  const { decision } = input;
  if (!isDecision(decision) || typeof approvalId !== "string") {
    throw new TypeError("Not a decision.");
  }
  const checked = checkDecisionNote(decision, input.note);
  if (checked.status === "malformed") throw new TypeError("Not a note.");
  const { task } = held;
  let request;
  try {
    request = await tx.approvals.find(approvalId);
  } catch (error) {
    if (error instanceof NotFoundError) return { status: "denied" };
    throw error;
  }
  if (!request || request.taskId !== task.id) return { status: "denied" };
  const sent = await orNull(
    tx.deliverables.version(task.id, request.deliverableId),
  );
  // A client user never reaches a version the team did not share.
  if (!sent || (actor.role === "CLIENT" && sent.sharedAt === null)) {
    return { status: "denied" };
  }
  if (checked.status === "invalid") return checked;

  const waiting = await tx.approvals.pending(task.id);
  const next = transition(request.status, decision, waiting?.id === request.id);
  if ("refused" in next) {
    const people = await tx.members.people();
    const nameOf = (id: string | null) => {
      const person = people.find((one) => one.id === id);
      return person ? nameOnly(person) : "Team member";
    };
    if (next.refused === "decided") {
      const done = (await tx.approvals.onTask(task.id)).find(
        (record) => record.id === request.id,
      );
      return {
        status: "decided",
        result: request.status === "APPROVED" ? "approved" : "changes",
        by: done?.decidedBy ? nameOnly(done.decidedBy) : "Team member",
        you: done?.decidedBy?.membershipId === actor.membershipId,
        at: done?.decidedAt ? moment(done.decidedAt) : "",
      };
    }
    const record = (await tx.approvals.onTask(task.id)).find(
      (one) => one.id === request.id,
    );
    if (record?.supersededByVersion != null) {
      const latest = await tx.deliverables.find(task.id);
      return {
        status: "replaced",
        version: sent.version,
        latest:
          latest && latest.sharedAt
            ? {
                version: latest.version,
                by: nameOf(latest.addedById),
                at: moment(latest.sharedAt),
              }
            : null,
      };
    }
    return { status: "gone" };
  }

  const approved = next.to === "APPROVED";
  const recorded = await tx.approvals.decide(request.id, {
    status: next.to,
    decidedById: actor.membershipId,
    note: checked.value,
    via,
  });
  if (!recorded) return { status: "gone" };

  const statuses = await workspaceStatuses(tx);
  const from = statuses.find((status) => status.id === task.statusId);
  const to = approved
    ? postApprovalTarget(statuses, (await tx.workspace.get()).postApprovalStatusId)
    : changesTarget(statuses);
  const moves = to && to.id !== task.statusId ? to : null;
  if (moves) {
    const saved = await tx.tasks.update(task.id, task.version, {
      ...task,
      statusId: moves.id,
    });
    // The workspace is locked, so this cannot lose; undo all if it does.
    if (!saved) throw new Error("The task changed while it was decided.");
    // A completed task keeps no "Reported done" flag (E10 S86).
    if (moves.category === "DONE") {
      await settleReport(tx, actor.membershipId, task.id, "cleared");
    }
  }
  const changes: Change[] = moves
    ? changesBetween({ status: from?.name ?? "" }, { status: moves.name })
    : [];
  changes.push({
    field: "approval",
    oldValue: null,
    newValue: `${approved ? "approved" : "changes"}:${sent.version}${
      approved && checked.value ? ":note" : ""
    }`,
  });
  await recordChanges(
    tx,
    { actorId: actor.membershipId, source: "APP" },
    { entityType: "task", entityId: task.id },
    changes,
  );
  // The owner hears of it, whoever decided (the client, or a team member for
  // them). A decision by the owner themselves is their own action: no notice.
  await notifyDecided(tx, {
    taskId: task.id,
    ownerId: task.ownerId,
    approvalId: request.id,
    actorId: actor.membershipId,
    outcome: approved ? "approved" : "changes",
    file: fileLabelOf(sent),
    version: sent.version,
    note: approved ? null : checked.value,
  });
  if (!approved && checked.value) {
    // The note is what the owner reads; Shared, by the one who decided.
    await insertComment(tx, actor, task.id, {
      body: checked.value,
      visibility: "SHARED",
      mentionIds: [],
      viaLink: via === "TOKEN",
    });
  }
  return {
    status: "ok",
    result: approved ? "approved" : "changes",
    version: sent.version,
    name: moves?.name ?? null,
  };
}

/**
 * A team member decides for the client (an Admin, or a Manager of the client
 * who does not own the task), recorded under their own name. A client user
 * decides through the portal's function instead.
 */
export async function decideApproval(
  actor: WorkActor,
  key: unknown,
  approvalId: unknown,
  input: unknown,
  db?: Db,
): Promise<DecideOutcome> {
  const number = taskNumber(key);
  if (number === null || actor.role === "CLIENT") return { status: "denied" };
  if (scopeFor(actor.role, "approval.decide") === "none") {
    return { status: "denied" };
  }
  const { decision, note } = Object(input) as DecideInput;
  if (!isDecision(decision) || typeof approvalId !== "string") {
    throw new TypeError("Not a decision.");
  }
  return forWorkspace(actor, db).transaction(
    async (tx): Promise<DecideOutcome> => {
      const held = await holdVisibleTask(actor, number, tx);
      if (!held || !couldDecideReview(actor, held.facts)) {
        return { status: "denied" };
      }
      return settleApproval(tx, actor, held, approvalId, { decision, note });
    },
  );
}
