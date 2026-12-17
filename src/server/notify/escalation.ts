// The overdue escalation (E07 S62): the day's check, scheduled by the tick at
// 08:00 workspace time (`notify.escalation`, one per workspace and local day).
//
// A task is overdue when it is open (not Done, not Parked) and due before the
// workspace's today, as in My Work. The check finds those tasks and, for each:
//
// - alerts the owner once, the first morning it is overdue (`OVERDUE_OWNER`,
//   key `escalate:owner:<task>:<due date>`);
// - alerts the client's Manager (else the Admins) once, when it has been overdue
//   for N = 2 calendar days (`OVERDUE_MANAGER`, key `escalate:mgr:...`). If the
//   owner is the client's only Manager, the Admins are told instead; a task with
//   no active owner says nobody is assigned.
//
// Each task is handled in its own transaction that first re-reads the task, so
// a task that is Done, Parked or re-dated since the list was read gets nothing,
// and a rolled-back run stores and queues nothing. The key holds the due date, so
// a re-dated task starts a new cycle (also to another past date), and the
// per-recipient unique key makes a repeat or a second runner store and queue
// nothing more. Delivery is the `notify.deliver` job of S60, which checks the
// person and their access again. Clients are never told. No Next.js imports.
import { escalationKey } from "../../lib/notification";
import { stagesDue } from "../../lib/escalation";
import type { NextAudience } from "../../lib/overdue-message";
import { localToday } from "../../lib/work-day";
import { forWorkspace, type EscalationTask } from "../data";
import type { JobHandler } from "../jobs";
import { notify, type NotifyData } from "./index";
import { resolveStageTwoTargets } from "./escalation-target";

/** Tasks read per page; the whole backlog is walked in pages of this many. */
const PAGE = 200;

const keysOf = (task: EscalationTask) => ({
  owner: escalationKey("owner", task.id, task.dueDate!),
  manager: escalationKey("mgr", task.id, task.dueDate!),
});

/** One task's two stages, in the caller's transaction. */
async function escalate(
  tx: NotifyData,
  taskId: string,
  now: Date,
  today: Date,
): Promise<void> {
  // Read again inside the transaction: what counts is the task as it is now.
  const task = await tx.notifications.escalationTask(taskId);
  if (!task?.dueDate) return;
  const stages = stagesDue(task, today);
  if (!stages.owner) return;
  const keys = keysOf(task);

  const people = await tx.members.people();
  const owner = people.find((person) => person.id === task.ownerId);
  const ownerHere = !!owner && owner.deactivatedAt === null && owner.role !== "CLIENT";
  const second = await resolveStageTwoTargets(tx, task.clientId, task.ownerId);
  const name = (target: { name: string | null; email: string }) =>
    target.name?.trim() || target.email;

  const next: NextAudience | null =
    second.targets.length > 0
      ? { names: second.targets.map(name), toAdmin: second.toAdmin }
      : null;
  await notify(tx, {
    event: "OVERDUE_OWNER",
    taskId: task.id,
    actorId: null,
    recipientIds: [task.ownerId],
    keyFor: () => keys.owner,
    now,
    instant: { kind: "overdueOwner", statusName: task.statusName, today, next },
  });

  if (!stages.manager || second.targets.length === 0) return;
  const existing = await tx.notifications.keyed([keys.owner, keys.manager]);
  // The manager is told once for a due date, whoever the targets are by then.
  if (existing.some((row) => row.dedupeKey === keys.manager)) return;
  const alerted = existing.find(
    (row) => row.dedupeKey === keys.owner && row.recipientId === task.ownerId,
  );
  await notify(tx, {
    event: "OVERDUE_MANAGER",
    taskId: task.id,
    actorId: null,
    recipientIds: second.targets.map((target) => target.id),
    keyFor: () => keys.manager,
    now,
    instant: {
      kind: "overdueManager",
      statusName: task.statusName,
      today,
      ownerName: ownerHere ? name(owner) : null,
      ownerAlertedOn: alerted ? localToday(alerted.createdAt) : null,
      toAdmin: second.toAdmin,
    },
  });
}

/** The day's check of one workspace. See the file comment. */
export function notifyEscalationHandler(): JobHandler {
  return async (job, { now, db }) => {
    // A job without a workspace can never succeed: finish it rather than retry it.
    if (!job.workspaceId) return;
    const data = forWorkspace({ workspaceId: job.workspaceId }, db);
    const today = localToday(now);

    const failures: unknown[] = [];
    for (let after = 0; ; ) {
      const page = await data.notifications.overdueTasks(today, after, PAGE);
      if (page.length === 0) break;
      after = page[page.length - 1].number;

      // What each task has already been told, in one read for the page.
      const sent = await data.notifications.keyed(
        page.flatMap((task) => Object.values(keysOf(task))),
      );
      const told = new Set(sent.map((row) => `${row.dedupeKey}|${row.recipientId}`));
      const toldAny = new Set(sent.map((row) => row.dedupeKey));

      for (const task of page) {
        const keys = keysOf(task);
        const stages = stagesDue(task, today);
        const ownerDone = told.has(`${keys.owner}|${task.ownerId}`);
        const managerDone = toldAny.has(keys.manager);
        // Nothing left to do for this due date.
        if (ownerDone && (!stages.manager || managerDone)) continue;
        try {
          await data.transaction((tx) => escalate(tx, task.id, now, today));
        } catch (error) {
          // One task must not stop the rest; the run is retried and is idempotent.
          failures.push(error);
        }
      }
      if (page.length < PAGE) break;
    }
    if (failures.length > 0) {
      throw new Error(
        `${failures.length} overdue ${failures.length === 1 ? "task" : "tasks"} could not be escalated: ${
          failures[0] instanceof Error ? failures[0].message : "unknown error"
        }`,
      );
    }
  };
}
