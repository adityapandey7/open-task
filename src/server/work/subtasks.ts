// A task's subtasks (E08 S64). A subtask is a real task with its own owner,
// status, due date and T-n key, under one parent and the same client, one level
// only. Reading is for anyone who may see the parent as staff; adding goes
// through the same path as creating a task (so the owner is checked and told),
// inside a transaction that holds the parent. A Client reads none of this file:
// the portal has its own whitelisted read. No Next.js imports.
import { day as shortDay, weekdayDay } from "../../lib/dates";
import {
  subtaskProgress,
  type Counted,
} from "../../lib/subtasks";
import {
  checkTask,
  taskKey,
  taskNumber,
  type TaskErrors,
} from "../../lib/task";
import { daysBetween, localToday } from "../../lib/work-day";
import { forWorkspace, type ScopedData, type SubtaskRecord } from "../data";
import { can, scopeFor, type Facts } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";
import { defaultStatus, workspaceStatuses } from "./statuses";
import { toChoice, type StatusChoice } from "./task-status";
import {
  findVisibleTask,
  holdVisibleTask,
  insertTask,
  mayEverOwn,
} from "./tasks";
import { failReadForTest } from "../jobs/test-clock";

const named = (person: { name: string | null; email: string }) =>
  person.name ?? person.email;

export interface SubtaskRow {
  key: string;
  title: string;
  visibility: "INTERNAL" | "SHARED";
  owner: string;
  ownerDeactivated: boolean;
  status: { id: string; name: string; category: StatusChoice["category"] };
  version: number;
  /** "Tue 22 Dec", or null without a due date. */
  due: string | null;
  overdue: boolean;
  /** "Done 14 Dec" for a Done subtask. */
  doneOn: string | null;
  /** The viewer may change its status. */
  canChange: boolean;
  /** The viewer may reassign it (the Edit page, a deactivated owner). */
  canReassign: boolean;
}

export interface SubtaskForm {
  parentTitle: string;
  parentVisibility: "INTERNAL" | "SHARED";
  client: string | null;
  /** The viewer first; a Member can only choose themselves. */
  owners: { id: string; label: string }[];
  statuses: { id: string; name: string }[];
  defaultStatusId: string;
}

export interface SubtasksView {
  /** The task this is the panel of. */
  key: string;
  /** Set when the task is itself a subtask: no list, no add. */
  parentKey: string | null;
  parentTitle: string | null;
  items: SubtaskRow[];
  done: number;
  total: number;
  /** The parent is in a Done category while subtasks are open. */
  openWhileDone: number;
  /** The viewer may add subtasks (the form is offered). */
  canAdd: boolean;
  /** Who to ask when they may not. */
  ownerName: string;
  /** Every status, for a row's menu; empty when no row can change. */
  choices: StatusChoice[];
  form: SubtaskForm | null;
}

export type AddSubtaskOutcome =
  /** No such task for this person (any more), or they may not add subtasks. */
  | { status: "denied" }
  /** The task is itself a subtask, and subtasks cannot have subtasks. */
  | { status: "is-subtask" }
  /** Nothing was created. */
  | { status: "invalid"; errors: TaskErrors }
  | { status: "ok"; key: string; view: SubtasksView };

function rowOf(
  actor: WorkActor,
  sub: SubtaskRecord,
  parentFacts: Facts,
  today: Date,
): SubtaskRow {
  // A subtask is its own task: the viewer's rights over it are theirs over a
  // task of that client, owner and all.
  const facts: Facts = {
    ...parentFacts,
    isTaskOwner: sub.ownerId === actor.membershipId,
    isWatcher: false,
  };
  const done = sub.status.category === "DONE";
  return {
    key: taskKey(sub.number),
    title: sub.title,
    visibility: sub.visibility,
    owner: named(sub.owner),
    ownerDeactivated: sub.owner.deactivatedAt !== null,
    status: {
      id: sub.status.id,
      name: sub.status.name,
      category: sub.status.category,
    },
    version: sub.version,
    due: sub.dueDate && weekdayDay(sub.dueDate),
    overdue: !!sub.dueDate && !done && daysBetween(sub.dueDate, today) > 0,
    doneOn: done ? shortDay(sub.statusChangedAt) : null,
    canChange: can(actor, "task.editStatus", facts),
    canReassign:
      can(actor, "task.editDetails", facts) && can(actor, "task.assign", facts),
  };
}

async function formFor(
  actor: WorkActor,
  data: ScopedData,
  task: {
    title: string;
    visibility: "INTERNAL" | "SHARED";
    client: { name: string; managerIds: string[] } | null;
  },
): Promise<SubtaskForm> {
  const [people, statuses] = await Promise.all([
    data.members.people(),
    workspaceStatuses(data),
  ]);
  const fixed = scopeFor(actor.role, "task.create") === "own";
  const owners = people
    .filter(mayEverOwn)
    // A Manager may only own tasks of the clients they work on.
    .filter(
      (person) =>
        person.role !== "MANAGER" ||
        !!task.client?.managerIds.includes(person.id),
    )
    .filter((person) => !fixed || person.id === actor.membershipId)
    .map((person) => ({
      id: person.id,
      label:
        named(person) +
        (person.id === actor.membershipId
          ? " (you)"
          : person.role === "GUEST"
            ? " (Guest)"
            : ""),
    }))
    // The viewer first, then in the order they joined.
    .sort(
      (a, b) =>
        Number(b.id === actor.membershipId) - Number(a.id === actor.membershipId),
    );
  return {
    parentTitle: task.title,
    parentVisibility: task.visibility,
    client: task.client?.name ?? null,
    owners,
    // The review status needs a deliverable first, so a new subtask never starts there.
    statuses: statuses
      .filter((status) => status.role !== "REVIEW")
      .map(({ id, name }) => ({ id, name })),
    defaultStatusId: defaultStatus(statuses).id,
  };
}

/** The subtasks panel of a task the actor may see as staff; null for anyone else. */
export async function getSubtasks(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<SubtasksView | null> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found) return null;
  const { task, facts } = found;
  const ownerName = named(task.owner);

  if (task.parent) {
    const parentKey = taskKey(task.parent.number);
    // The parent's title only for someone who may see the parent.
    const seen = await findVisibleTask(actor, parentKey, data);
    return {
      key: taskKey(task.number),
      parentKey,
      parentTitle: seen?.task.title ?? null,
      items: [],
      done: 0,
      total: 0,
      openWhileDone: 0,
      canAdd: false,
      ownerName,
      choices: [],
      form: null,
    };
  }

  const subs = await data.tasks.subtasksOf(task.id);
  // Under the e2e flag only: a subtask with this title makes the read fail, so a
  // test can see the load-failed state and Retry (RETRO E04 #5).
  for (const sub of subs) failReadForTest(sub.title);
  const today = localToday(new Date());
  const items = subs.map((sub) => rowOf(actor, sub, facts, today));
  const progress = subtaskProgress(
    items.map((item): Counted => ({ done: item.status.category === "DONE" })),
  );
  const canAdd =
    can(actor, "subtask.edit", facts) &&
    scopeFor(actor.role, "task.create") !== "none";
  const statuses = await workspaceStatuses(data);
  return {
    key: taskKey(task.number),
    parentKey: null,
    parentTitle: null,
    items,
    done: progress.done,
    total: progress.total,
    openWhileDone:
      task.status.category === "DONE" ? progress.total - progress.done : 0,
    canAdd,
    ownerName,
    choices: items.some((item) => item.canChange)
      ? statuses.map(toChoice)
      : [],
    form: canAdd ? await formFor(actor, data, task) : null,
  };
}

/** What the add form sends. */
export interface SubtaskInput {
  title: string;
  ownerId: string;
  statusId: string;
  /** "2026-12-22", or "". */
  dueDate: string;
  visibility: "INTERNAL" | "SHARED";
}

/**
 * Adds a subtask under a task the actor may edit. It is made by the same path
 * as any new task, so its owner is checked (and told) the same way; it takes
 * the parent's client, and is Internal unless the parent is Shared and the
 * form says so. Everything is checked again inside the transaction.
 */
export async function addSubtask(
  actor: WorkActor,
  key: unknown,
  input: unknown,
  db?: Db,
): Promise<AddSubtaskOutcome> {
  const number = taskNumber(key);
  const sent = (input ?? {}) as Partial<Record<keyof SubtaskInput, unknown>>;
  if (
    typeof input !== "object" ||
    input === null ||
    typeof sent.title !== "string" ||
    typeof sent.ownerId !== "string" ||
    typeof sent.statusId !== "string" ||
    typeof sent.dueDate !== "string" ||
    (sent.visibility !== "INTERNAL" && sent.visibility !== "SHARED")
  ) {
    throw new TypeError("Not a subtask.");
  }
  if (
    scopeFor(actor.role, "task.view") === "none" ||
    scopeFor(actor.role, "task.create") === "none" ||
    number === null
  ) {
    return { status: "denied" };
  }
  const { visibility } = sent;
  const { title, ownerId, statusId, dueDate } = sent as {
    title: string;
    ownerId: string;
    statusId: string;
    dueDate: string;
  };

  const outcome = await forWorkspace(actor, db).transaction(
    async (tx): Promise<AddSubtaskOutcome | { status: "made"; key: string }> => {
      const held = await holdVisibleTask(actor, number, tx);
      if (!held || !can(actor, "subtask.edit", held.facts)) {
        return { status: "denied" };
      }
      const { task } = held;
      if (task.parentId !== null) return { status: "is-subtask" };

      const errors: TaskErrors = {};
      const checked = checkTask({
        title,
        description: "",
        clientId: task.clientId ?? "",
        projectId: task.projectId ?? "",
        ownerId,
        statusId,
        priority: task.priority,
        startDate: "",
        dueDate,
      });
      if (checked.status === "malformed") throw new TypeError("Not a subtask.");
      if (checked.status === "invalid") Object.assign(errors, checked.errors);
      if (ownerId === "") errors.ownerId = "Choose one owner.";
      if (visibility === "SHARED" && task.visibility !== "SHARED") {
        errors.visibility = "A subtask cannot be shared while its parent is Internal.";
      }
      if (Object.keys(errors).length > 0 || checked.status !== "ok") {
        return { status: "invalid", errors };
      }
      const made = await insertTask(actor, tx, checked.values, {
        parentId: task.id,
        parentKey: taskKey(task.number),
        visibility,
      });
      if (made.status === "invalid") return made;
      return { status: "made", key: made.key };
    },
  );
  if (outcome.status !== "made") return outcome;
  const view = await getSubtasks(actor, key, db);
  // The parent was visible a moment ago; if it no longer is, nothing more to say.
  if (!view) return { status: "denied" };
  return { status: "ok", key: outcome.key, view };
}
