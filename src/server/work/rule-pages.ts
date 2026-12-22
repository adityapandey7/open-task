// What the recurring-rule screens read (E08 S66): the list, a rule's page, the
// rule form's choices and the Repeat panel of a task. Everything is checked
// against the viewer again here; the engine (recurrence.ts) does the writing. No
// Next.js imports.
import {
  fullWeekdayDay,
  localFullDay,
  localFullWeekdayDay,
  weekdayDay,
} from "../../lib/dates";
import { PRIORITY_LABELS, taskKey, type OwnerChoice, type TaskPriority } from "../../lib/task";
import {
  dueWords,
  previewRows,
  runLine,
  scheduleWords,
  stateFromRule,
  ruleNumber,
  type Line,
  type PreviewRow,
  type RuleFormState,
} from "../../lib/recurrence-view";
import { addDays, daysBetween, localToday } from "../../lib/work-day";
import { forWorkspace, type ClientRecord, type ScopedData } from "../data";
import { listClients } from "./clients";
import type { Db, WorkActor } from "./actor";
import { getRule, listRules } from "./recurrence";
import { maySetUp, ruleNumbers } from "./rule-access";
import { findVisibleTask, mayEverOwn, orNull } from "./tasks";

const named = (person: { name: string | null; email: string }) =>
  person.name?.trim() || person.email;

/** "A", "A or B", "A, B or C". */
const orList = (items: string[]) =>
  items.length <= 1
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;

/** The Admins and the client's Managers a person without rights can ask. */
async function whoToAsk(
  data: Pick<ScopedData, "members" | "clients">,
  clientId: string | null,
): Promise<string[]> {
  const people = await data.members.people();
  const admins = people
    .filter((person) => person.role === "ADMIN" && person.deactivatedAt === null)
    .map((person) => `${named(person)} (Admin)`);
  const client: ClientRecord | null = clientId
    ? await orNull(data.clients.get(clientId))
    : null;
  const managers = (client?.managers ?? [])
    .filter((m) => m.role === "MANAGER" && m.deactivatedAt === null)
    .map((m) => `${named(m)} (Manager)`);
  return [...admins, ...managers];
}

/** "Priya Nair (Admin) or Karan Mehta (Manager)". */
export const askWords = (asks: string[]) => orList(asks);

// ---- The list ----

export const RULE_TABS = ["active", "stopped"] as const;
export type RuleTab = (typeof RULE_TABS)[number];

export interface RuleRow {
  id: string;
  number: string;
  title: string;
  /** "Every week on Monday" */
  schedule: string;
  created: number;
  client: string;
  owner: string;
  ownerDeactivated: boolean;
  /** "Mon 21 Dec", "Retrying daily since Mon 14 Dec", or "None". */
  next: string;
  status: "active" | "stopped" | "needs-owner";
}

export interface RuleListView {
  tab: RuleTab;
  counts: { active: number; stopped: number };
  rows: RuleRow[];
  /** Admin and Manager: "New rule". */
  canCreate: boolean;
}

/** The rules this viewer may see, for the list; null for a client user. */
export async function getRuleList(
  actor: WorkActor,
  asked: unknown,
  now: Date,
  db?: Db,
): Promise<RuleListView | null> {
  const rules = await listRules(actor, db);
  if (!rules) return null;
  const tab: RuleTab = asked === "stopped" ? "stopped" : "active";
  const data = forWorkspace(actor, db);
  const today = localToday(now);
  const [numbers, created, people, clients] = await Promise.all([
    ruleNumbers(data),
    data.recurrence.taskCounts(),
    data.members.people(),
    data.clients.list(),
  ]);
  const who = new Map(people.map((person) => [person.id, person]));
  const where = new Map(clients.map((client) => [client.id, client.name]));
  const rows = rules
    .filter((rule) => (rule.stoppedAt ? "stopped" : "active") === tab)
    .map((rule): RuleRow => {
      const owner = who.get(rule.ownerId);
      const ownerDeactivated = owner?.deactivatedAt != null;
      const stopped = rule.stoppedAt !== null;
      const owed = rule.nextOccurrence !== null && rule.nextOccurrence <= today;
      return {
        id: rule.id,
        number: ruleNumber(numbers.get(rule.id) ?? 0),
        title: rule.title,
        schedule: scheduleWords(rule),
        created: created.get(rule.id) ?? 0,
        client: where.get(rule.clientId) ?? "A client",
        owner: owner ? named(owner) : "Someone",
        ownerDeactivated,
        next: stopped
          ? "None"
          : ownerDeactivated && owed
            ? `Retrying daily since ${weekdayDay(rule.nextOccurrence!)}`
            : rule.nextOccurrence
              ? weekdayDay(rule.nextOccurrence)
              : "None",
        status: stopped ? "stopped" : ownerDeactivated ? "needs-owner" : "active",
      };
    });
  return {
    tab,
    counts: {
      active: rules.filter((rule) => !rule.stoppedAt).length,
      stopped: rules.filter((rule) => rule.stoppedAt).length,
    },
    rows,
    canCreate: actor.role === "ADMIN" || actor.role === "MANAGER",
  };
}

// ---- A rule's page ----

export interface RuleHistoryLine {
  id: string;
  when: string;
  /** Skipped and tried-again lines are warnings; the rest are plain. */
  tone: "ok" | "warn";
  label: "Created" | "Caught up" | "Skipped" | "Tried again";
  line: Line;
}

export interface RulePageView {
  id: string;
  number: string;
  title: string;
  client: { id: string; name: string };
  stopped: { on: string; by: string } | null;
  createdBy: string;
  createdOn: string;
  schedule: string;
  starts: string;
  ends: string;
  owner: { name: string; deactivated: boolean };
  priority: string;
  due: string;
  checklist: string[];
  taskCount: number;
  history: RuleHistoryLine[];
  preview: PreviewRow[];
  /** A stopped rule: "Mon 7 Sep to Mon 14 Dec 2026". */
  ran: string | null;
  /** "Mon 21 Dec 2026", or null. */
  nextTask: string | null;
  /** The owner cannot be given the task: what the warning says, and since when. */
  ownerWarning: { name: string; skippedDay: string | null } | null;
  canManage: boolean;
  /** Who a person without rights can ask, "Priya Nair (Admin) or ...". */
  ask: string;
  /** Task keys in the history link to their pages (Admin and Manager). */
  linkTasks: boolean;
  tasksHref: string;
}

/** One rule for its page; null if this viewer may not see it. */
export async function getRulePage(
  actor: WorkActor,
  ruleId: unknown,
  now: Date,
  db?: Db,
): Promise<RulePageView | null> {
  const view = await getRule(actor, ruleId, db);
  if (!view) return null;
  const { rule, runs, taskCount, canManage } = view;
  const data = forWorkspace(actor, db);
  const today = localToday(now);
  const [numbers, people, client] = await Promise.all([
    ruleNumbers(data),
    data.members.people(),
    data.clients.get(rule.clientId),
  ]);
  const who = new Map(people.map((person) => [person.id, person]));
  const owner = who.get(rule.ownerId);
  const ownerDeactivated = owner?.deactivatedAt != null;
  const stopped = rule.stoppedAt !== null;
  const asks = canManage ? [] : await whoToAsk(data, rule.clientId);
  const lastMade = runs.find((run) => run.taskId && run.occurrenceDate);
  const owed = rule.nextOccurrence !== null && rule.nextOccurrence <= today;
  return {
    id: rule.id,
    number: ruleNumber(numbers.get(rule.id) ?? 0),
    title: rule.title,
    client: { id: client.id, name: client.name },
    stopped: stopped
      ? {
          on: localFullWeekdayDay(rule.stoppedAt!),
          by: rule.stoppedById ? named(who.get(rule.stoppedById) ?? { name: null, email: "Someone" }) : "Someone",
        }
      : null,
    createdBy: named(who.get(rule.createdById) ?? { name: null, email: "Someone" }),
    createdOn: localFullDay(rule.createdAt),
    schedule: scheduleWords(rule),
    starts: fullWeekdayDay(rule.startDate),
    ends: rule.endDate ? fullWeekdayDay(rule.endDate) : "No end date",
    owner: { name: owner ? named(owner) : "Someone", deactivated: ownerDeactivated },
    priority: PRIORITY_LABELS[rule.priority as TaskPriority],
    due: dueWords(rule.dueOffsetDays),
    checklist: rule.checklist,
    taskCount,
    history: runs.map((run) => ({
      id: run.id,
      when: weekdayDay(run.runDay),
      tone: run.kind === "SKIPPED" ? "warn" : "ok",
      label:
        run.kind === "CAUGHT_UP"
          ? "Caught up"
          : run.kind === "CREATED"
            ? "Created"
            : run.retry
              ? "Tried again"
              : "Skipped",
      line: runLine(run, run.taskNumber ? taskKey(run.taskNumber) : null),
    })),
    preview:
      stopped || !rule.nextOccurrence
        ? []
        : previewRows(rule, rule.dueOffsetDays, rule.nextOccurrence),
    ran: stopped
      ? lastMade?.occurrenceDate
        ? `${weekdayDay(rule.startDate)} to ${fullWeekdayDay(lastMade.occurrenceDate)}`
        : "It never made a task"
      : null,
    nextTask: rule.nextOccurrence && !stopped ? fullWeekdayDay(rule.nextOccurrence) : null,
    ownerWarning:
      !stopped && ownerDeactivated && owner
        ? { name: named(owner), skippedDay: owed ? weekdayDay(rule.nextOccurrence!) : null }
        : null,
    canManage,
    ask: askWords(asks),
    linkTasks: actor.role === "ADMIN" || actor.role === "MANAGER",
    tasksHref: `/tasks?client=${rule.clientId}&recurring=yes`,
  };
}

// ---- The form ----

export interface RuleFormView {
  mode: "create" | "edit";
  ruleId: string | null;
  number: string | null;
  clients: { id: string; name: string }[];
  owners: OwnerChoice[];
  initial: RuleFormState;
  /** The workspace's today, YYYY-MM-DD. */
  today: string;
  clientLocked: boolean;
  startLocked: boolean;
  /** Edit: what the "future tasks only" note says. */
  made: { count: number; lastKey: string | null; lastOn: string | null; todayText: string } | null;
  /** Edit: the day the preview counts from (the next date, not today). */
  previewFrom: string | null;
  /** A stored rule's weekdays, for "every N weeks" while the start is locked. */
  weekdaysKept: number[] | null;
  /** Where a create form came from, for the crumbs and the heading. */
  from: { kind: "task"; key: string } | { kind: "similar"; number: string } | null;
}

export type RuleFormOutcome =
  /** The viewer may not set up or change rules (or this one). */
  | { status: "denied"; ask: string }
  /** The rule is stopped: it is final. */
  | { status: "stopped"; id: string }
  | ({ status: "ok" } & RuleFormView);

const iso = (date: Date) => date.toISOString().slice(0, 10);

/** The clients and people a rule form may offer this viewer. */
async function formChoices(actor: WorkActor, db: Db | undefined, keep?: string) {
  const data = forWorkspace(actor, db);
  const [clients, people] = await Promise.all([
    listClients(actor, db),
    data.members.people(),
  ]);
  const managed = clients ?? [];
  const owners: OwnerChoice[] = people
    .filter((person) => mayEverOwn(person) || person.id === keep)
    .map((person) => ({
      id: person.id,
      name: named(person),
      guest: person.role === "GUEST",
      clientIds:
        person.role === "MANAGER"
          ? managed.filter((c) => c.managers.some((m) => m.id === person.id)).map((c) => c.id)
          : null,
    }));
  return {
    clients: managed.map(({ id, name }) => ({ id, name })),
    owners,
  };
}

/**
 * The form for a new rule (blank, from a task, or "a similar rule" from an
 * existing one) or for editing one. Null for something that is not there for
 * this viewer.
 */
export async function getRuleForm(
  actor: WorkActor,
  ask: { rule?: unknown; task?: unknown; similar?: unknown },
  now: Date,
  db?: Db,
): Promise<RuleFormOutcome | null> {
  if (actor.role === "CLIENT") return null;
  const data = forWorkspace(actor, db);
  const today = localToday(now);
  const tomorrow = addDays(today, 1);
  const todayText = `${weekdayDay(today)} ${today.getUTCFullYear()}`;
  const denied = async (clientId: string | null): Promise<RuleFormOutcome> => ({
    status: "denied",
    ask: askWords(await whoToAsk(data, clientId)),
  });

  if (typeof ask.rule === "string") {
    const view = await getRule(actor, ask.rule, db);
    if (!view) return null;
    const { rule, runs, taskCount } = view;
    if (rule.stoppedAt) return { status: "stopped", id: rule.id };
    if (!view.canManage) return denied(rule.clientId);
    const numbers = await ruleNumbers(data);
    const last = runs.find((run) => run.taskId && run.taskNumber);
    const choices = await formChoices(actor, db, rule.ownerId);
    const owed = rule.nextOccurrence !== null && rule.nextOccurrence <= today;
    const state = stateFromRule(rule);
    return {
      status: "ok",
      mode: "edit",
      ruleId: rule.id,
      number: ruleNumber(numbers.get(rule.id) ?? 0),
      ...choices,
      initial: state,
      today: iso(today),
      clientLocked: true,
      startLocked: taskCount > 0,
      made: {
        count: taskCount,
        lastKey: last?.taskNumber ? taskKey(last.taskNumber) : null,
        lastOn: last?.occurrenceDate ? weekdayDay(last.occurrenceDate) : null,
        todayText,
      },
      previewFrom: iso(owed ? rule.nextOccurrence! : tomorrow),
      weekdaysKept: rule.weekdays.length > 0 ? rule.weekdays : null,
      from: null,
    };
  }

  // Creating: rights first, then the template.
  if (actor.role !== "ADMIN" && actor.role !== "MANAGER") return denied(null);
  const choices = await formChoices(actor, db);
  const blank: RuleFormState = {
    title: "",
    clientId: "",
    ownerId: "",
    priority: "MEDIUM",
    dueOffset: "0",
    checklist: [],
    kind: "weekly",
    weekdays: [((tomorrow.getUTCDay() + 6) % 7) + 1],
    dayOfMonth: String(tomorrow.getUTCDate()),
    every: "2",
    unit: "weeks",
    startDate: iso(tomorrow),
    endDate: "",
    projectId: "",
    description: "",
  };
  const base = {
    status: "ok" as const,
    mode: "create" as const,
    ruleId: null,
    number: null,
    ...choices,
    today: iso(today),
    clientLocked: false,
    startLocked: false,
    made: null,
    previewFrom: null,
    weekdaysKept: null,
  };

  if (typeof ask.task === "string") {
    const found = await findVisibleTask(actor, ask.task, data);
    if (!found) return null;
    const { task } = found;
    if (!task.client || !(await maySetUp(actor, task.client.id, data))) {
      return denied(task.client?.id ?? null);
    }
    const items = await data.checklist.list(task.id);
    const offset = task.dueDate
      ? Math.max(0, daysBetween(localToday(task.createdAt), task.dueDate))
      : 0;
    const ownerOk =
      task.owner.deactivatedAt === null &&
      choices.owners.some((owner) => owner.id === task.owner.membershipId);
    return {
      ...base,
      initial: {
        ...blank,
        title: task.title,
        description: task.description,
        clientId: task.client.id,
        projectId: task.project?.id ?? "",
        ownerId: ownerOk ? task.owner.membershipId : "",
        priority: task.priority,
        dueOffset: String(Math.min(offset, 365)),
        checklist: items.map((item) => item.text),
      },
      from: { kind: "task", key: taskKey(task.number) },
    };
  }

  if (typeof ask.similar === "string") {
    const view = await getRule(actor, ask.similar, db);
    if (!view) return null;
    if (!view.canManage) return denied(view.rule.clientId);
    const numbers = await ruleNumbers(data);
    const state = stateFromRule(view.rule);
    return {
      ...base,
      initial: {
        ...state,
        startDate: iso(tomorrow),
        endDate: "",
        weekdays:
          view.rule.weekdays.length > 0
            ? [...view.rule.weekdays]
            : [((tomorrow.getUTCDay() + 6) % 7) + 1],
        dayOfMonth: String(view.rule.dayOfMonth ?? tomorrow.getUTCDate()),
        // A rule's owner who has left is not carried over.
        ownerId: choices.owners.some((o) => o.id === state.ownerId) ? state.ownerId : "",
      },
      from: { kind: "similar", number: ruleNumber(numbers.get(view.rule.id) ?? 0) },
    };
  }

  return { ...base, initial: blank, from: null };
}

// ---- The Repeat panel of a task ----

export type RepeatPanel =
  /** One-time task. `canSet`: Admin or the client's Manager. */
  | { state: "none"; canSet: boolean; ask: string; hasClient: boolean; href: string }
  /** The rule made this task: the marker says it; there is no panel. */
  | { state: "made" };

/** What the Repeat panel of a task says; null if the viewer may not see the task. */
export async function getRepeatPanel(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<RepeatPanel | null> {
  if (actor.role === "CLIENT") return null;
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found) return null;
  const { task } = found;
  if (task.repeat) return { state: "made" };
  const canSet = task.client ? await maySetUp(actor, task.client.id, data) : false;
  return {
    state: "none",
    canSet,
    hasClient: task.client !== null,
    ask: canSet || !task.client ? "" : askWords(await whoToAsk(data, task.client.id)),
    href: `/recurring/new?task=${taskKey(task.number)}`,
  };
}
