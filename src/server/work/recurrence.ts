// Recurring tasks (E08 S65): the rules that make a task on a schedule, the day's
// generation, and the functions S66 will put screens on. No Next.js imports.
//
// A rule's `nextOccurrence` is the first day not yet handled. The day's job
// (`recurrence.generate`, scheduled by the notification tick from 08:00) looks at
// every rule whose next day has come, each in its own transaction that first
// takes the workspace lock (the one task numbering uses), so two runners take
// turns:
//
// - the latest due day gets one task; earlier ones (an outage, or days skipped
//   for a missing owner) are not created and are recorded on the rule's history;
// - a task exists once per rule and day (a unique index, and a check under the
//   lock), however often or by however many runners it runs;
// - an owner who is deactivated or may no longer be given the task: nothing is
//   created, the day is recorded, the Admins are told, the rule stays due and is
//   tried again the next day;
// - a stopped rule, or one past its end date, makes nothing.
import { addDays, localToday } from "../../lib/work-day";
import {
  checkRule,
  dueFor,
  firstOnOrAfter,
  LOOKBACK_DAYS,
  MAX_RULES_PER_WORKSPACE,
  occurrencesBetween,
  skipNoticeKey,
  SKIPPED_DATES_KEPT,
  type RuleErrors,
  type RuleValues,
  type Schedule,
} from "../../lib/recurrence";
import { taskKey } from "../../lib/task";
import {
  forWorkspace,
  type NewTask,
  type RuleRecord,
  type RunRecord,
  type ScopedData,
} from "../data";
import type { JobHandler } from "../jobs";
import { notifyAssigned } from "../notify/events";
import { can, scopeFor } from "../policy/permissions";
import { changesBetween, recordChanges } from "./activity";
import type { Db, WorkActor } from "./actor";
import { mayManage, maySee } from "./rule-access";
import { defaultStatus, workspaceStatuses } from "./statuses";
import { GONE, logged, mayBeGiven, orNull } from "./tasks";

const EPOCH = new Date(0);
const RULES_PER_RUN = 500;

/** The actor is still who the session says (active, same role). */
async function stillThem(actor: WorkActor, tx: Pick<ScopedData, "members">) {
  const asking = await orNull(tx.members.hold(actor.membershipId));
  return !!asking && asking.deactivatedAt === null && asking.role === actor.role;
}

// ---- Generating ----

type Made =
  | { status: "none" }
  | { status: "created"; key: string }
  | { status: "skipped" };

/**
 * One rule for one day, inside a transaction that holds the workspace lock.
 * Returns what happened. Idempotent: the day's task exists once.
 */
async function generate(
  tx: ScopedData,
  ruleId: string,
  today: Date,
  now: Date,
): Promise<Made> {
  const rule = await tx.recurrence.get(ruleId);
  if (!rule || rule.stoppedAt || !rule.nextOccurrence || rule.nextOccurrence > today) {
    return { status: "none" };
  }
  const floor = addDays(today, -LOOKBACK_DAYS);
  const from = rule.nextOccurrence < floor ? floor : rule.nextOccurrence;
  const days = occurrencesBetween(rule, from, today);
  const afterToday = firstOnOrAfter(rule, addDays(today, 1));
  if (days.length === 0) {
    await tx.recurrence.setNext(rule.id, afterToday);
    return { status: "none" };
  }
  const latest = days[days.length - 1];
  const earlier = days.slice(0, -1);
  // Made already (a runner that stopped before it moved the rule on).
  if (await tx.recurrence.hasTask(rule.id, latest)) {
    await tx.recurrence.setNext(rule.id, afterToday);
    return { status: "none" };
  }

  const owner = (await tx.members.people()).find((p) => p.id === rule.ownerId);
  const ownerName = owner ? (owner.name ?? owner.email) : null;
  if (!(await mayBeGiven(tx, rule.ownerId, rule.clientId))) {
    const retry = (await tx.recurrence.lastRunKind(rule.id, today)) === "SKIPPED";
    const recorded = await tx.recurrence.addRun(rule.id, {
      runDay: today,
      kind: "SKIPPED",
      retry,
      occurrenceDate: latest,
      taskId: null,
      ownerName,
      skippedCount: 0,
      skippedDates: [],
    });
    if (recorded) await tellAdmins(tx, rule, today, now);
    return { status: "skipped" };
  }

  const statuses = await workspaceStatuses(tx);
  const status = defaultStatus(statuses);
  const client = await orNull(tx.clients.get(rule.clientId));
  const project = rule.projectId ? await orNull(tx.projects.get(rule.projectId)) : null;
  const creator = await orNull(tx.members.get(rule.createdById));
  const actorId = creator ? rule.createdById : rule.ownerId;

  const task: NewTask = {
    number: await tx.tasks.nextNumber(),
    title: rule.title,
    description: rule.description,
    clientId: rule.clientId,
    projectId: rule.projectId,
    ownerId: rule.ownerId,
    assignedById: actorId,
    statusId: status.id,
    priority: rule.priority,
    visibility: rule.visibility,
    startDate: null,
    dueDate: dueFor(latest, rule.dueOffsetDays),
    recurrenceRuleId: rule.id,
    occurrenceDate: latest,
  };
  const { id } = await tx.tasks.create(task);
  // Copied unticked: each task's list is its own from here on.
  for (const text of rule.checklist) await tx.checklist.add(id, text);
  await recordChanges(
    tx,
    { actorId, source: "AUTOMATIC" },
    { entityType: "task", entityId: id },
    changesBetween(
      {},
      logged(task, {
        client: client?.name ?? null,
        project: project?.name ?? null,
        status: status.name,
      }),
    ),
  );
  await notifyAssigned(tx, {
    taskId: id,
    ownerId: rule.ownerId,
    actorId,
    version: 0,
    now,
  });
  await tx.recurrence.addRun(rule.id, {
    runDay: today,
    kind: earlier.length > 0 ? "CAUGHT_UP" : "CREATED",
    retry: false,
    occurrenceDate: latest,
    taskId: id,
    ownerName,
    skippedCount: earlier.length,
    skippedDates: earlier.slice(-SKIPPED_DATES_KEPT),
  });
  await tx.recurrence.setNext(rule.id, afterToday);
  return { status: "created", key: taskKey(task.number) };
}

/** Every active Admin hears of a skipped day once (in-app only). */
async function tellAdmins(
  tx: ScopedData,
  rule: RuleRecord,
  today: Date,
  now: Date,
): Promise<void> {
  const people = await tx.members.people();
  const admins = people.filter(
    (person) => person.role === "ADMIN" && person.deactivatedAt === null,
  );
  await tx.notifications.insertMany(
    admins.map((admin) => ({
      recipientId: admin.id,
      event: "RECURRENCE_SKIPPED" as const,
      taskId: null,
      recurrenceRuleId: rule.id,
      actorId: null,
      dedupeKey: skipNoticeKey(rule.id, today),
      inApp: true,
    })),
    now,
  );
}

/**
 * The job of one workspace and day: every rule that is due, each in its own
 * transaction, so one rule's failure rolls back only itself and the job is
 * retried (it is idempotent).
 */
export const recurrenceGenerateHandler: JobHandler = async (job, { now, db }) => {
  // A job without a workspace can never succeed: finish it rather than retry it.
  if (!job.workspaceId) return;
  const data = forWorkspace({ workspaceId: job.workspaceId }, db);
  const today = localToday(now);
  const due = await data.recurrence.due(today, RULES_PER_RUN);
  const failures: unknown[] = [];
  for (const { id } of due) {
    try {
      await data.transaction(async (tx) => {
        await tx.tasks.holdNumbering();
        await generate(tx, id, today, now);
      });
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `${failures.length} recurring ${failures.length === 1 ? "rule" : "rules"} could not run: ${
        failures[0] instanceof Error ? failures[0].message : "unknown error"
      }`,
    );
  }
};

// ---- Setting up, editing, stopping ----

export type RuleOutcome =
  /** Not allowed, or no such rule for this person (any more). Nothing was saved. */
  | { status: "denied" }
  | { status: "invalid"; errors: RuleErrors }
  /** The workspace has the most rules it may. */
  | { status: "full" }
  /** The rule was stopped: it is final. */
  | { status: "stopped" }
  | { status: "ok"; id: string; nextOccurrence: Date | null; created: string | null };

const scheduleOf = (values: RuleValues): Schedule => values;

/**
 * Creates a rule. When its first day is today, that day's task is made at once,
 * in the same transaction. A start date before today is refused.
 */
export async function createRule(
  actor: WorkActor,
  input: unknown,
  now: Date,
  db?: Db,
): Promise<RuleOutcome> {
  if (scopeFor(actor.role, "recurrence.manage") === "none") return { status: "denied" };
  if (typeof input !== "object" || input === null) throw new TypeError("Not a rule.");
  const today = localToday(now);
  const checked = checkRule(input as never, today);
  if (checked.status === "invalid") return checked;
  const { values } = checked;

  return forWorkspace(actor, db).transaction(async (tx): Promise<RuleOutcome> => {
    await tx.tasks.holdNumbering();
    if (!(await stillThem(actor, tx))) return { status: "denied" };
    const client = await orNull(tx.clients.get(values.clientId));
    if (!client || !(await mayManage(actor, client.id, tx))) {
      return { status: "denied" };
    }
    if ((await tx.recurrence.count()) >= MAX_RULES_PER_WORKSPACE) {
      return { status: "full" };
    }
    const errors: RuleErrors = {};
    if (values.projectId) {
      const project = await orNull(tx.projects.get(values.projectId));
      if (!project || project.client.id !== client.id) errors.projectId = GONE.projectId;
    }
    if (!(await mayBeGiven(tx, values.ownerId, client.id))) errors.ownerId = GONE.ownerId;
    if (Object.keys(errors).length > 0) return { status: "invalid", errors };

    const rule = await tx.recurrence.create({
      title: values.title,
      description: values.description,
      clientId: values.clientId,
      projectId: values.projectId,
      priority: values.priority,
      visibility: "INTERNAL",
      ownerId: values.ownerId,
      createdById: actor.membershipId,
      freq: values.freq,
      interval: values.interval,
      weekdays: values.weekdays,
      dayOfMonth: values.dayOfMonth,
      startDate: values.startDate,
      endDate: values.endDate,
      dueOffsetDays: values.dueOffsetDays,
      checklist: values.checklist,
      nextOccurrence: firstOnOrAfter(scheduleOf(values), values.startDate),
    });
    let created: string | null = null;
    if (rule.nextOccurrence && rule.nextOccurrence <= today) {
      const made = await generate(tx, rule.id, today, now);
      if (made.status === "created") created = made.key;
    }
    const after = await tx.recurrence.get(rule.id);
    return {
      status: "ok",
      id: rule.id,
      nextOccurrence: after?.nextOccurrence ?? null,
      created,
    };
  });
}

/**
 * Edits a rule for the future only: no task it made is touched. The client and
 * (once it has made tasks) the start date cannot change. The next day is worked
 * out again from tomorrow, except that a day already owed (an owner who could
 * not be given the task) stays owed, so fixing the owner catches up.
 */
export async function editRule(
  actor: WorkActor,
  ruleId: unknown,
  input: unknown,
  now: Date,
  db?: Db,
): Promise<RuleOutcome> {
  if (scopeFor(actor.role, "recurrence.manage") === "none" || typeof ruleId !== "string") {
    return { status: "denied" };
  }
  if (typeof input !== "object" || input === null) throw new TypeError("Not a rule.");
  const today = localToday(now);

  return forWorkspace(actor, db).transaction(async (tx): Promise<RuleOutcome> => {
    await tx.tasks.holdNumbering();
    if (!(await stillThem(actor, tx))) return { status: "denied" };
    const rule = await orNull(Promise.resolve(tx.recurrence.get(ruleId)));
    if (!rule || !(await mayManage(actor, rule.clientId, tx))) {
      return { status: "denied" };
    }
    if (rule.stoppedAt) return { status: "stopped" };

    const startLocked = (await tx.recurrence.taskCount(rule.id)) > 0;
    const sent = input as Record<string, unknown>;
    const startDate = startLocked || sent.startDate === undefined
      ? rule.startDate.toISOString().slice(0, 10)
      : sent.startDate;
    const startSame = startDate === rule.startDate.toISOString().slice(0, 10);
    const checked = checkRule(
      { ...sent, clientId: rule.clientId, startDate } as never,
      startSame ? EPOCH : today,
    );
    if (checked.status === "invalid") return checked;
    const { values } = checked;

    const errors: RuleErrors = {};
    if (values.projectId) {
      const project = await orNull(tx.projects.get(values.projectId));
      if (!project || project.client.id !== rule.clientId) errors.projectId = GONE.projectId;
    }
    // Only a new owner is checked: a rule may keep an owner who has left.
    if (values.ownerId !== rule.ownerId && !(await mayBeGiven(tx, values.ownerId, rule.clientId))) {
      errors.ownerId = GONE.ownerId;
    }
    if (Object.keys(errors).length > 0) return { status: "invalid", errors };

    const owed = rule.nextOccurrence !== null && rule.nextOccurrence <= today;
    const next = firstOnOrAfter(
      scheduleOf(values),
      owed ? rule.nextOccurrence! : addDays(today, 1),
    );
    await tx.recurrence.update(rule.id, {
      title: values.title,
      description: values.description,
      projectId: values.projectId,
      priority: values.priority,
      ownerId: values.ownerId,
      freq: values.freq,
      interval: values.interval,
      weekdays: values.weekdays,
      dayOfMonth: values.dayOfMonth,
      startDate: values.startDate,
      endDate: values.endDate,
      dueOffsetDays: values.dueOffsetDays,
      checklist: values.checklist,
      nextOccurrence: next,
    });
    return { status: "ok", id: rule.id, nextOccurrence: next, created: null };
  });
}

/** Stops a rule for good: it makes nothing more, and the tasks it made stay. */
export async function stopRule(
  actor: WorkActor,
  ruleId: unknown,
  now: Date,
  db?: Db,
): Promise<RuleOutcome> {
  if (scopeFor(actor.role, "recurrence.manage") === "none" || typeof ruleId !== "string") {
    return { status: "denied" };
  }
  return forWorkspace(actor, db).transaction(async (tx): Promise<RuleOutcome> => {
    await tx.tasks.holdNumbering();
    if (!(await stillThem(actor, tx))) return { status: "denied" };
    const rule = await orNull(Promise.resolve(tx.recurrence.get(ruleId)));
    if (!rule || !(await mayManage(actor, rule.clientId, tx))) {
      return { status: "denied" };
    }
    if (!(await tx.recurrence.stop(rule.id, actor.membershipId, now))) {
      return { status: "stopped" };
    }
    return { status: "ok", id: rule.id, nextOccurrence: null, created: null };
  });
}

// ---- Reading ----

export interface RuleView {
  rule: RuleRecord;
  /** Newest first; for the rule page's history. */
  runs: RunRecord[];
  taskCount: number;
  /** Whether this person may edit or stop it (S66 shows the others a lock). */
  canManage: boolean;
}

/** One rule, its history and what the viewer may do; null if they may not see it. */
export async function getRule(
  actor: WorkActor,
  ruleId: unknown,
  db?: Db,
): Promise<RuleView | null> {
  if (actor.role === "CLIENT" || typeof ruleId !== "string") return null;
  const data = forWorkspace(actor, db);
  const rule = await orNull(Promise.resolve(data.recurrence.get(ruleId)));
  if (!rule || !(await maySee(actor, rule.clientId, data))) return null;
  const [runs, taskCount] = await Promise.all([
    data.recurrence.runs(rule.id, 50),
    data.recurrence.taskCount(rule.id),
  ]);
  // Whoever may see it and has the right for this client (Admin, its Manager).
  const canManage = can(actor, "recurrence.manage", {
    inAssignedClient: actor.role === "MANAGER",
  });
  return { rule, runs, taskCount, canManage };
}

/** The rules this person may see, newest first; null for a client user. */
export async function listRules(
  actor: WorkActor,
  db?: Db,
): Promise<RuleRecord[] | null> {
  if (actor.role === "CLIENT") return null;
  const data = forWorkspace(actor, db);
  const rules = await data.recurrence.list();
  const seen: RuleRecord[] = [];
  for (const rule of rules) {
    if (await maySee(actor, rule.clientId, data)) seen.push(rule);
  }
  return seen;
}
