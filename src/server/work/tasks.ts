// Tasks. Every function checks the actor itself, and takes only ids of this
// workspace's records. No Next.js imports.
import { day as shortDay, fullDay, moment, weekdayDay } from "../../lib/dates";
import { needsTriage } from "../../lib/email-task";
import { markerWords, ruleNumber } from "../../lib/recurrence-view";
import {
  checkTask,
  checkTaskEdit,
  DATES_OUT_OF_ORDER,
  datesOutOfOrder,
  mayOwn,
  parseDay,
  sentFields,
  taskKey,
  taskNumber,
  type EditableField,
  type OwnerChoice,
  type TaskErrors,
} from "../../lib/task";
import {
  PAGE_SIZE,
  pageOf,
  parseListQuery,
  type ListQuery,
} from "../../lib/task-list";
import {
  openWords,
  parentInternalLine,
  sharedSubtasksBlock,
} from "../../lib/subtasks";
import { groupName, orderGroups, sliceGroups } from "../../lib/task-groups";
import type { GroupBy } from "../../lib/task-query";
import { daysBetween, localToday } from "../../lib/work-day";
import {
  forWorkspace,
  NotFoundError,
  type NewTask,
  type Person,
  type ProjectRecord,
  type ScopedData,
  type SubtaskRecord,
  type TaskFilter,
  type TaskLine,
  type TaskRecord,
  type TaskRow,
  type TaskUpdate,
} from "../data";
import { notifyAssigned } from "../notify/events";
import { can, scopeFor, type Facts } from "../policy/permissions";
import { clientScope } from "../portal/scope";
import { editableFields } from "../policy/task-fields";
import { changesBetween, recordChanges, type Origin } from "./activity";
import { assignment, type Db, type WorkActor } from "./actor";
import { listClients } from "./clients";
import { listProjects } from "./projects";
import { settleReport } from "./report-flag";
import { maySee, ruleNumbers } from "./rule-access";
import { defaultStatus, workspaceStatuses } from "./statuses";

/** Client users never own tasks. */
export const mayEverOwn = (person: { role: string; deactivatedAt: Date | null }) =>
  person.deactivatedAt === null && person.role !== "CLIENT";

export interface TaskFormOptions {
  /** A to Z. */
  clients: { id: string; name: string }[];
  projects: { id: string; name: string; clientId: string }[];
  /** In the order they joined. Just the actor if they cannot choose. */
  owners: OwnerChoice[];
  statuses: { id: string; name: string }[];
  defaultStatusId: string;
  /** A Manager cannot see a task without a client. */
  clientRequired: boolean;
  /** A Member creates for themselves only. */
  ownerFixed: boolean;
  /** An Admin in a workspace that has no clients at all. */
  noClientsYet: boolean;
}

export type TaskForm =
  | { status: "denied" }
  /** A Manager assigned to no client has nothing they may choose. */
  | { status: "no-clients" }
  | ({ status: "ok" } & TaskFormOptions);

/** Whether to offer "New task". */
export async function mayCreateTask(
  actor: WorkActor,
  db?: Db,
): Promise<boolean> {
  const scope = scopeFor(actor.role, "task.create");
  if (scope !== "assignedClients") return scope !== "none";
  return ((await listClients(actor, db))?.length ?? 0) > 0;
}

function ownerChoice(
  person: Person,
  clients: { id: string; managers: { id: string }[] }[],
): OwnerChoice {
  return {
    id: person.id,
    name: person.name ?? person.email,
    guest: person.role === "GUEST",
    clientIds:
      person.role === "MANAGER"
        ? clients
            .filter((c) => c.managers.some((m) => m.id === person.id))
            .map((c) => c.id)
        : null,
  };
}

/** What the "New task" form may offer this actor. */
export async function getTaskForm(
  actor: WorkActor,
  db?: Db,
): Promise<TaskForm> {
  const scope = scopeFor(actor.role, "task.create");
  if (scope === "none") return { status: "denied" };
  // The same scoping as the Clients and Projects areas: assigned ones for a
  // Manager, those with their own tasks for a Member.
  const [clients, projects] = await Promise.all([
    listClients(actor, db),
    listProjects(actor, db),
  ]);
  const clientRequired = scope === "assignedClients";
  if (clientRequired && !clients?.length) return { status: "no-clients" };
  const data = forWorkspace(actor, db);
  const [people, statuses] = await Promise.all([
    data.members.people(),
    workspaceStatuses(data),
  ]);
  const ownerFixed = scope === "own";
  const offered = (clients ?? []).map(({ id, name }) => ({ id, name }));
  return {
    status: "ok",
    clients: offered,
    projects: (projects ?? []).map(({ id, name, client }) => ({
      id,
      name,
      clientId: client.id,
    })),
    owners: people
      .filter(mayEverOwn)
      .filter((person) => !ownerFixed || person.id === actor.membershipId)
      .map((person) => ownerChoice(person, clients ?? []))
      // A Manager of none of these clients could own nothing here.
      .filter(
        (owner) =>
          !clientRequired || offered.some(({ id }) => mayOwn(owner, id)),
      ),
    statuses: statuses.map(({ id, name }) => ({ id, name })),
    defaultStatusId: defaultStatus(statuses).id,
    clientRequired,
    ownerFixed,
    noClientsYet: scope === "all" && offered.length === 0,
  };
}

export const GONE = {
  clientId: "You can no longer use this client. Choose another one.",
  projectId: "You can no longer use this project. Choose another one.",
  ownerId:
    "This person can no longer be given this task. Choose someone else.",
  statusId: "That status is no longer available. Choose another one.",
} as const;

export type CreateTaskOutcome =
  | { status: "denied" }
  /** Nothing was created. */
  | { status: "invalid"; errors: TaskErrors }
  | { status: "ok"; key: string };

export async function orNull<T>(query: Promise<T>): Promise<T | null> {
  try {
    return await query;
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

const isoDay = (date: Date | null) =>
  date?.toISOString().slice(0, 10) ?? null;

/** The fields that can change, as the activity log words them. */
function loggedFields(task: TaskUpdate, status: string) {
  return {
    title: task.title,
    description: task.description || null,
    // People by membership id: erasure (S93) then has one place to anonymise.
    owner: task.ownerId,
    assignedBy: task.assignedById,
    // The name as it was, so history still reads if it changes or goes.
    status,
    priority: task.priority,
    visibility: task.visibility,
    startDate: isoDay(task.startDate),
    dueDate: isoDay(task.dueDate),
  };
}

/** A new task's fields as the activity log words them. */
export function logged(task: NewTask, names: ChosenNames) {
  const { title, description, ...rest } = loggedFields(task, names.status);
  return {
    created: taskKey(task.number),
    title,
    description,
    // Names as they were, as for the status.
    client: names.client,
    project: names.project,
    ...rest,
  };
}

/**
 * Creates a task and its activity entries, all or nothing. Every choice is
 * checked again inside the transaction, with the memberships and assignments it
 * rests on locked, so that access removed meanwhile cannot slip a write in.
 */
export async function createTask(
  actor: WorkActor,
  input: unknown,
  db?: Db,
): Promise<CreateTaskOutcome> {
  const scope = scopeFor(actor.role, "task.create");
  if (scope === "none") return { status: "denied" };
  const checked = checkTask(input);
  if (checked.status === "malformed") throw new TypeError("Not a task.");
  const errors: TaskErrors =
    checked.status === "invalid" ? { ...checked.errors } : {};
  // Reported together with the other missing fields.
  if (
    scope === "assignedClients" &&
    (input as { clientId?: unknown }).clientId === ""
  ) {
    errors.clientId = "Choose a client.";
  }
  if (checked.status === "invalid" || errors.clientId) {
    return { status: "invalid", errors };
  }
  const { values } = checked;

  return forWorkspace(actor, db).transaction(
    async (tx): Promise<CreateTaskOutcome> => {
      // First, so that two creations never wait for each other's locks.
      await tx.tasks.holdNumbering();
      const asking = await tx.members.hold(actor.membershipId);
      if (asking?.deactivatedAt !== null || asking.role !== actor.role) {
        return { status: "denied" };
      }
      const made = await insertTask(actor, tx, values, {});
      return made.status === "ok"
        ? { status: "ok", key: made.key }
        : made;
    },
  );
}

/** What makes a new task a subtask (E08 S64). */
export interface SubtaskOf {
  parentId: string;
  /** "T-142": for the History of both tasks. */
  parentKey: string;
  /** Shared only under a Shared parent; the caller has checked. */
  visibility: "INTERNAL" | "SHARED";
}

/**
 * The inside of createTask, once the transaction holds the workspace and the
 * actor's membership: every choice is checked again, the task and its activity
 * are written and its owner is told. A subtask (E08 S64) goes through the very
 * same path, so its owner is checked and told like any task's.
 */
export async function insertTask(
  actor: WorkActor,
  tx: ScopedData,
  values: Extract<ReturnType<typeof checkTask>, { status: "ok" }>["values"],
  under: Partial<SubtaskOf>,
): Promise<
  | { status: "invalid"; errors: TaskErrors }
  | { status: "ok"; key: string; id: string }
> {
  const choices = await checkChoices(actor, values, tx);
  if (choices.status === "invalid") return choices;
  const { clientId, projectId, ownerId, statusId } = choices;

  const task: NewTask = {
    number: await tx.tasks.nextNumber(),
    title: values.title,
    description: values.description,
    clientId,
    projectId,
    ownerId,
    assignedById: actor.membershipId,
    statusId,
    priority: values.priority,
    visibility: under.visibility ?? "INTERNAL",
    startDate: values.startDate,
    dueDate: values.dueDate,
    ...(under.parentId ? { parentId: under.parentId } : {}),
  };
  const { id } = await tx.tasks.create(task);
  await recordChanges(
    tx,
    { actorId: actor.membershipId, source: "APP" },
    { entityType: "task", entityId: id },
    [
      ...changesBetween({}, logged(task, choices.names)),
      // How a subtask came to be, on its own History...
      ...(under.parentKey
        ? [{ field: "subtaskOf", oldValue: null, newValue: under.parentKey }]
        : []),
    ],
  );
  // ...and on its parent's.
  if (under.parentId) {
    await recordChanges(
      tx,
      { actorId: actor.membershipId, source: "APP" },
      { entityType: "task", entityId: under.parentId },
      [
        {
          field: "subtask",
          oldValue: null,
          newValue: `${taskKey(task.number)} ${task.title}`,
        },
      ],
    );
  }
  // A new task is at version 0. Giving it to yourself tells nobody.
  await notifyAssigned(tx, {
    taskId: id,
    ownerId,
    actorId: actor.membershipId,
    version: 0,
  });
  return { status: "ok", key: taskKey(task.number), id };
}

interface ChosenNames {
  client: string | null;
  project: string | null;
  status: string;
}

type Choices =
  | { status: "invalid"; errors: TaskErrors }
  | {
      status: "ok";
      clientId: string | null;
      projectId: string | null;
      ownerId: string;
      statusId: string;
      names: ChosenNames;
    };

/** Whether the actor may file this task there and give it to that person. */
async function checkChoices(
  actor: WorkActor,
  values: {
    clientId: string;
    projectId: string;
    ownerId: string;
    statusId: string;
  },
  tx: ScopedData,
): Promise<Choices> {
  const scope = scopeFor(actor.role, "task.create");
  const errors: TaskErrors = {};
  const clientId = values.clientId || null;
  const projectId = values.projectId || null;
  const ownerId = values.ownerId;
  const isSelf = ownerId === actor.membershipId;

  // The client, and for a Manager their assignment to it.
  let inAssignedClient = false;
  let clientName: string | null = null;
  let projectName: string | null = null;
  if (clientId) {
    const client = await orNull(tx.clients.get(clientId));
    clientName = client?.name ?? null;
    if (client && scope === "assignedClients") {
      inAssignedClient = await tx.clients.holdManager(
        client.id,
        actor.membershipId,
      );
      if (!inAssignedClient) errors.clientId = GONE.clientId;
    } else if (
      !client ||
      (scope === "own" &&
        !(await tx.tasks.isOwner(actor.membershipId, { clientId })))
    ) {
      errors.clientId = GONE.clientId;
    }
  }

  // The project must be one of that client's.
  if (projectId && !errors.clientId) {
    const project: ProjectRecord | null = await orNull(
      tx.projects.get(projectId),
    );
    if (
      !project ||
      project.client.id !== clientId ||
      (scope === "own" &&
        !(await tx.tasks.isOwner(actor.membershipId, { projectId })))
    ) {
      errors.projectId = GONE.projectId;
    }
    projectName = project?.name ?? null;
  }

  // Exactly one owner: an active person who could see the task.
  const owner = await orNull(tx.members.hold(ownerId));
  if (!owner || !mayEverOwn(owner) || (scope === "own" && !isSelf)) {
    errors.ownerId = GONE.ownerId;
  } else if (owner.role === "MANAGER" && !errors.clientId) {
    if (!clientId || !(await tx.clients.holdManager(clientId, owner.id))) {
      errors.ownerId = GONE.ownerId;
    }
  }

  const statuses = await workspaceStatuses(tx);
  const status = values.statusId
    ? statuses.find((s) => s.id === values.statusId)
    : defaultStatus(statuses);
  if (!status) errors.statusId = GONE.statusId;

  if (Object.keys(errors).length > 0 || !status) {
    return { status: "invalid", errors };
  }
  // The role table has the last word.
  const facts = { inAssignedClient, isTaskOwner: isSelf };
  if (
    !can(actor, "task.create", facts) ||
    !can(actor, "task.assign", facts)
  ) {
    return { status: "invalid", errors: { ownerId: GONE.ownerId } };
  }
  return {
    status: "ok",
    clientId,
    projectId,
    ownerId,
    statusId: status.id,
    names: { client: clientName, project: projectName, status: status.name },
  };
}

const named = (person: { name: string | null; email: string }) =>
  person.name ?? person.email;

interface VisibleTask {
  task: TaskRecord;
  /** What the policy needs to know about this task and this actor. */
  facts: Facts;
}

/**
 * Who is asking. The staff functions of this folder serve "staff" and deny a
 * client user outright; only the portal (src/server/portal) asks as "client",
 * and gets only its own company's Shared tasks.
 */
export type Audience = "staff" | "client";

/**
 * The task with this short ID, if the actor may see it. Null alike for an
 * unknown ID, another workspace's and one outside the actor's scope. Everything
 * shown on or about one task goes through here.
 */
export async function findVisibleTask(
  actor: WorkActor,
  key: unknown,
  data: Pick<ScopedData, "tasks">,
  audience: Audience = "staff",
): Promise<VisibleTask | null> {
  if (scopeFor(actor.role, "task.view") === "none") return null;
  const number = taskNumber(key);
  if (number === null) return null;
  if (audience === "client") {
    const scope = clientScope(actor);
    if (!scope) return null;
    // The query already holds the company and Shared; the facts are a second
    // layer, so that the role table is honest too.
    const task = await data.tasks.findSharedOf(scope.clientId, number);
    if (!task) return null;
    const facts = {
      ownCompany: task.client?.id === scope.clientId,
      sharedWithClient: task.visibility === "SHARED",
    };
    return can(actor, "task.view", facts) ? { task, facts } : null;
  }
  if (actor.role === "CLIENT") return null;
  const task = await data.tasks.findByNumber(number);
  if (!task) return null;
  const facts = {
    ...assignment(actor, task.client?.managerIds ?? []),
    isTaskOwner: task.owner.membershipId === actor.membershipId,
    isWatcher: task.watchers.some(
      (watcher) => watcher.membershipId === actor.membershipId,
    ),
  };
  return can(actor, "task.view", facts) ? { task, facts } : null;
}

export interface HeldTask {
  task: TaskRow;
  facts: Facts;
  /** Membership ids watching it. */
  watcherIds: string[];
}

/**
 * The same, for a write: inside a transaction, with the workspace, the actor's
 * membership and assignment locked, in the order every task write takes them.
 * Null if the actor may not (or may no longer) see the task.
 */
export async function holdVisibleTask(
  actor: WorkActor,
  number: number,
  tx: ScopedData,
  audience: Audience = "staff",
): Promise<HeldTask | null> {
  const scope = scopeFor(actor.role, "task.view");
  if (scope === "none") return null;
  const company = audience === "client" ? clientScope(actor) : null;
  if ((audience === "client") !== (actor.role === "CLIENT")) return null;
  if (audience === "client" && !company) return null;
  // The workspace first: it is also what keeps two edits of a task apart.
  await tx.tasks.holdNumbering();
  const asking = await tx.members.hold(actor.membershipId);
  if (asking?.deactivatedAt !== null || asking.role !== actor.role) return null;
  const task = await tx.tasks.find(number);
  if (!task) return null;
  if (company) {
    // Their company may have changed since the session was read.
    if (asking.clientId !== company.clientId) return null;
    const facts = {
      ownCompany: task.clientId === company.clientId,
      sharedWithClient: task.visibility === "SHARED",
    };
    return can(actor, "task.view", facts)
      ? { task, facts, watcherIds: [] }
      : null;
  }
  const watcherIds = await tx.watchers.ids(task.id);
  const facts = {
    inAssignedClient:
      scope === "assignedClients" &&
      task.clientId !== null &&
      (await tx.clients.holdManager(task.clientId, actor.membershipId)),
    isTaskOwner: task.ownerId === actor.membershipId,
    isWatcher: watcherIds.includes(actor.membershipId),
  };
  return can(actor, "task.view", facts) ? { task, facts, watcherIds } : null;
}

export interface TaskView {
  key: string;
  title: string;
  description: string;
  owner: string;
  ownerDeactivated: boolean;
  assignedBy: string;
  status: { name: string; category: TaskRecord["status"]["category"] };
  priority: TaskRecord["priority"];
  visibility: TaskRecord["visibility"];
  startDate: Date | null;
  dueDate: Date | null;
  client: { id: string; name: string } | null;
  project: { id: string; name: string } | null;
  /** False for someone who may only read the client's name. */
  canOpenClient: boolean;
  /** What the one edit button offers. */
  edit: "details" | "progress" | null;
  /** Set for a subtask (E08 S64); `title` is null if the actor cannot see the parent. */
  parent: { key: string; title: string | null } | null;
  /** An email created it (E10 S82). */
  fromEmail: boolean;
  /** An email created it and it has no client yet: Needs triage. */
  triage: boolean;
  /** Needs triage, and this viewer (an Admin or the owner) may set the client. */
  canSetClient: boolean;
  /** Done and all subtasks of a parent; null with none. */
  subtasks: { done: number; total: number } | null;
  /** Someone replied "Done" by email and nobody has confirmed it yet (E10 S85). */
  reportedDone: {
    by: string;
    /** The viewer is the one who reported it. */
    you: boolean;
    /** "21 Dec 2026, 23:50" */
    at: string;
    /** How it came (E10 S88). */
    via: "email" | "WhatsApp";
    /** Who may confirm it, "Sam Okafor (Admin)"; null when nobody is left to. */
    confirmer: string | null;
  } | null;
  /** The due date was last changed by an email reply (E10 S85). */
  dueByEmail: { was: string; at: string; via?: "EMAIL" | "WHATSAPP" } | null;
  /** Set for a task a recurrence rule made (E08 S66). */
  repeat: {
    ruleId: string;
    /** "Repeats weekly", or "Repeated weekly, stopped". */
    words: string;
    stopped: boolean;
    /** "R-7" */
    number: string;
    /** "Mon 14 Dec": the day the rule made it for. */
    on: string | null;
    /** The viewer may open the rule's page. */
    linked: boolean;
  } | null;
}

/** "details" for the whole form, "progress" for status and dates. */
function editMode(fields: EditableField[]): TaskView["edit"] {
  if (fields.includes("title")) return "details";
  return fields.length > 0 ? "progress" : null;
}

export async function getTask(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<TaskView | null> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found) return null;
  const { task, facts } = found;
  // The parent's title only for someone who may see the parent.
  const parentKey = task.parent ? taskKey(task.parent.number) : null;
  const parentSeen = parentKey
    ? await findVisibleTask(actor, parentKey, data)
    : null;
  const subtasks =
    task.subtaskCount > 0
      ? ((await data.tasks.subtaskCounts([task.id])).get(task.id) ?? null)
      : null;
  const repeat = task.repeat
    ? {
        ruleId: task.repeat.ruleId,
        words: markerWords(task.repeat),
        stopped: task.repeat.stopped,
        number: ruleNumber(
          (await ruleNumbers(data)).get(task.repeat.ruleId) ?? 0,
        ),
        on: task.repeat.occurrenceDate
          ? weekdayDay(task.repeat.occurrenceDate)
          : null,
        linked: task.client ? await maySee(actor, task.client.id, data) : false,
      }
    : null;
  const reportedDone = task.reportedDone
    ? await reportedDoneView(actor, task, task.reportedDone, data)
    : null;
  const dueByEmail = can(actor, "task.viewHistory", facts)
    ? await dueChangedByEmail(task.id, data)
    : null;
  return {
    repeat,
    reportedDone,
    dueByEmail,
    key: taskKey(task.number),
    title: task.title,
    description: task.description,
    owner: named(task.owner),
    ownerDeactivated: task.owner.deactivatedAt !== null,
    // Nobody assigned a task an email made, until someone gives it to another person.
    assignedBy:
      task.fromEmail &&
      task.assignedBy.membershipId === task.owner.membershipId
        ? "Email capture"
        : named(task.assignedBy),
    status: { name: task.status.name, category: task.status.category },
    priority: task.priority,
    visibility: task.visibility,
    startDate: task.startDate,
    dueDate: task.dueDate,
    client: task.client && { id: task.client.id, name: task.client.name },
    project: task.project,
    canOpenClient: can(actor, "client.view", facts),
    fromEmail: task.fromEmail,
    triage: needsTriage({
      fromEmail: task.fromEmail,
      clientId: task.client?.id ?? null,
    }),
    canSetClient:
      needsTriage({ fromEmail: task.fromEmail, clientId: task.client?.id ?? null }) &&
      (actor.role === "ADMIN" || facts.isTaskOwner === true),
    edit: editMode(editableFields(actor, facts)),
    parent: parentKey
      ? { key: parentKey, title: parentSeen?.task.title ?? null }
      : null,
    subtasks,
  };
}

/** Who reported the task done and who may confirm it (E10 S85): a Manager of the client, else an Admin. */
async function reportedDoneView(
  actor: WorkActor,
  task: TaskRecord,
  reported: NonNullable<TaskRecord["reportedDone"]>,
  data: Pick<ScopedData, "members">,
): Promise<NonNullable<TaskView["reportedDone"]>> {
  const people = (await data.members.people()).filter(
    (person) => person.deactivatedAt === null && person.id !== reported.by.membershipId,
  );
  const managers = new Set(task.client?.managerIds ?? []);
  const manager = people.find((person) => person.role === "MANAGER" && managers.has(person.id));
  const admin = people.find((person) => person.role === "ADMIN");
  return {
    by: named(reported.by),
    you: reported.by.membershipId === actor.membershipId,
    at: moment(reported.at),
    via: reported.via === "WHATSAPP" ? "WhatsApp" : "email",
    confirmer: manager
      ? `${named(manager)} (Manager)`
      : admin
        ? `${named(admin)} (Admin)`
        : null,
  };
}

/** "Was 23 Dec 2026, changed by email" when the newest due date change came from an email. */
async function dueChangedByEmail(
  taskId: string,
  data: Pick<ScopedData, "activity">,
): Promise<TaskView["dueByEmail"]> {
  const last = await data.activity.latestOf("task", taskId, "dueDate");
  if (!last || (last.source !== "EMAIL" && last.source !== "WHATSAPP")) return null;
  const was = last.oldValue ? parseDay(last.oldValue) : null;
  return {
    was: was ? fullDay(was) : "Not set",
    at: moment(last.createdAt),
    via: last.source,
  };
}

export interface TaskEditForm {
  mode: "details" | "progress";
  key: string;
  /** Sent back with the changes: what the person was looking at. */
  version: number;
  title: string;
  client: string | null;
  project: string | null;
  assignedBy: string;
  /** Who may be chosen, plus the owner it has now. Empty unless "details". */
  owners: { id: string; label: string }[];
  statuses: { id: string; name: string }[];
  /** As the inputs hold them. */
  values: Record<EditableField, string>;
  /** The version the client is being asked to approve; null if none is. */
  awaitingVersion: number | null;
}

export type TaskEdit =
  /** The actor may see the task but change nothing about it. */
  { status: "denied" } | ({ status: "ok" } & TaskEditForm);

/** Null if the actor may not see the task at all. */
export async function getTaskEdit(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<TaskEdit | null> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found) return null;
  const { task, facts } = found;
  const fields = editableFields(actor, facts);
  const mode = editMode(fields);
  if (!mode) return { status: "denied" };
  const [statuses, people] = await Promise.all([
    workspaceStatuses(data),
    fields.includes("ownerId") ? data.members.people() : [],
  ]);
  const current = task.owner.membershipId;
  const owners = people
    .filter(
      (person) =>
        person.id === current ||
        (mayEverOwn(person) &&
          (person.role !== "MANAGER" ||
            !!task.client?.managerIds.includes(person.id))),
    )
    .map((person) => ({
      id: person.id,
      label:
        named(person) +
        (person.deactivatedAt
          ? " (deactivated)"
          : person.role === "GUEST"
            ? " (Guest)"
            : ""),
    }));
  return {
    status: "ok",
    mode,
    key: taskKey(task.number),
    version: task.version,
    title: task.title,
    client: task.client?.name ?? null,
    project: task.project?.name ?? null,
    assignedBy: named(task.assignedBy),
    owners,
    statuses: statuses.map(({ id, name }) => ({ id, name })),
    values: {
      title: task.title,
      description: task.description,
      ownerId: current,
      statusId: task.status.id,
      priority: task.priority,
      startDate: isoDay(task.startDate) ?? "",
      dueDate: isoDay(task.dueDate) ?? "",
      visibility: task.visibility,
    },
    awaitingVersion: await pendingVersion(data, task.id),
  };
}

/** The version a waiting approval request is about; null if none waits. */
async function pendingVersion(
  data: Pick<ScopedData, "approvals" | "deliverables">,
  taskId: string,
): Promise<number | null> {
  const pending = await data.approvals.pending(taskId);
  if (!pending) return null;
  const sent = await orNull(
    data.deliverables.version(taskId, pending.deliverableId),
  );
  return sent?.version ?? null;
}

export type UpdateTaskOutcome =
  /** No such task for this actor (any more). Nothing was saved. */
  | { status: "denied" }
  /** They can see it, but may not change something that was sent. */
  | { status: "not-allowed" }
  /** Someone changed it after the form was loaded. Nothing was saved. */
  | { status: "conflict" }
  | { status: "invalid"; errors: TaskErrors }
  | { status: "ok" };

const NO_SHARING = "Not available: this task has no client.";
const WITHDRAW_FIRST = "Withdraw the approval request first.";

/**
 * Saves the fields that were sent, with their activity entries, all or nothing.
 * Every field sent must be one the actor may change, whether or not its value
 * differs. Locks are taken in the same order as when a task is created.
 */
export async function updateTask(
  actor: WorkActor,
  key: unknown,
  version: unknown,
  input: unknown,
  db?: Db,
): Promise<UpdateTaskOutcome> {
  const number = taskNumber(key);
  if (scopeFor(actor.role, "task.view") === "none" || number === null) {
    return { status: "denied" };
  }
  const checked = checkTaskEdit(input);
  if (checked.status === "malformed" || !Number.isInteger(version)) {
    throw new TypeError("Not a task edit.");
  }
  const sent = sentFields(input);

  return forWorkspace(actor, db).transaction(
    async (tx): Promise<UpdateTaskOutcome> => {
      const held = await holdVisibleTask(actor, number, tx);
      if (!held) return { status: "denied" };
      const { task, facts } = held;
      const allowed = editableFields(actor, facts);
      if (!sent.every((field) => allowed.includes(field))) {
        return { status: "not-allowed" };
      }
      if (task.version !== version) return { status: "conflict" };
      if (checked.status === "invalid") return checked;
      return applyFields(actor, task, checked.changes, tx);
    },
  );
}

/**
 * A parent's subtasks that are not Done (a Done category), in the order they
 * were made. The completion check of the task page, the board and the bulk edit
 * all read it, so they cannot disagree on what "open" means.
 */
export async function openSubtasksOf(
  data: Pick<ScopedData, "tasks">,
  taskId: string,
): Promise<SubtaskRecord[]> {
  return (await data.tasks.subtasksOf(taskId)).filter(
    (one) => one.status.category !== "DONE",
  );
}

/** What an owner must be to be given this task; locked until the end. */
export async function mayBeGiven(
  tx: ScopedData,
  ownerId: string,
  clientId: string | null,
): Promise<boolean> {
  const owner = await orNull(tx.members.hold(ownerId));
  if (!owner || !mayEverOwn(owner)) return false;
  if (owner.role !== "MANAGER") return true;
  return (
    clientId !== null && (await tx.clients.holdManager(clientId, owner.id))
  );
}

/**
 * The rest of an update, once the actor is known to be allowed and the task is
 * held (the single edit and the bulk edit both end here).
 */
export async function applyFields(
  actor: WorkActor,
  task: TaskRow,
  changes: Partial<TaskUpdate>,
  tx: ScopedData,
  /** Where the change came from: the app, or an email reply (E10 S85). */
  origin: Pick<Origin, "source" | "sourceMessageId"> = { source: "APP" },
): Promise<UpdateTaskOutcome> {
  const next: TaskRow = { ...task, ...changes };
  const errors: TaskErrors = {};
  // Choices are checked only when they change: a task keeps a deactivated
  // owner while its other fields are edited.
  if (next.ownerId !== task.ownerId) {
    next.assignedById = actor.membershipId;
    if (!(await mayBeGiven(tx, next.ownerId, task.clientId))) {
      errors.ownerId = GONE.ownerId;
    }
  }
  const statuses = await workspaceStatuses(tx);
  const status = statuses.find((s) => s.id === next.statusId);
  if (!status) errors.statusId = GONE.statusId;
  if (datesOutOfOrder(next.startDate, next.dueDate)) {
    errors.dueDate = DATES_OUT_OF_ORDER;
  }
  if (next.visibility === "SHARED" && task.clientId === null) {
    errors.visibility = NO_SHARING;
  }
  // The client is being asked to decide: the task stays where they can see it.
  if (
    next.visibility === "INTERNAL" &&
    task.visibility === "SHARED" &&
    (await tx.approvals.hasPending(task.id))
  ) {
    errors.visibility = WITHDRAW_FIRST;
  }
  // Subtasks (E08 S64): the same rules the database holds, said in words.
  if (
    next.visibility === "SHARED" &&
    task.visibility !== "SHARED" &&
    task.parentId
  ) {
    const parent = await tx.tasks.findById(task.parentId);
    if (parent && parent.visibility !== "SHARED" && !errors.visibility) {
      errors.visibility = parentInternalLine(taskKey(parent.number));
    }
  }
  if (next.visibility === "INTERNAL" && task.visibility === "SHARED") {
    const shared = await tx.tasks.subtasksOf(task.id, { sharedOnly: true });
    if (shared.length > 0 && !errors.visibility) {
      errors.visibility = sharedSubtasksBlock(
        shared.map((one) => taskKey(one.number)),
      );
    }
  }
  const was = statuses.find((s) => s.id === task.statusId);
  if (
    status?.category === "DONE" &&
    was?.category !== "DONE" &&
    next.statusId !== task.statusId
  ) {
    // The edit form has no confirm step: that is on the task page.
    const open = await openSubtasksOf(tx, task.id);
    if (open.length > 0) {
      errors.statusId = `${taskKey(task.number)} has ${openWords(open.length)}. Complete them first, or change its status on the task page, where you can confirm.`;
    }
  }
  if (Object.keys(errors).length > 0 || !status) {
    return { status: "invalid", errors };
  }

  const before = statuses.find((s) => s.id === task.statusId);
  const changed = changesBetween(
    loggedFields(task, before?.name ?? ""),
    loggedFields(next, status.name),
  );
  // Nothing differs: nothing to write or log.
  if (changed.length === 0) return { status: "ok" };
  if (!(await tx.tasks.update(task.id, task.version, next))) {
    return { status: "conflict" };
  }
  // An owner does not also watch: the new one drops off, and it is logged.
  if (
    next.ownerId !== task.ownerId &&
    (await tx.watchers.remove(task.id, next.ownerId))
  ) {
    changed.push({ field: "watcher", oldValue: next.ownerId, newValue: null });
  }
  await recordChanges(
    tx,
    { actorId: actor.membershipId, ...origin },
    { entityType: "task", entityId: task.id },
    changed,
  );
  // A completed task keeps no "Reported done" flag (E10 S86).
  if (status.category === "DONE" && next.statusId !== task.statusId) {
    await settleReport(tx, actor.membershipId, task.id, "cleared");
  }
  // Only a new owner is told; title, status and the other fields tell nobody.
  if (next.ownerId !== task.ownerId) {
    await notifyAssigned(tx, {
      taskId: task.id,
      ownerId: next.ownerId,
      actorId: actor.membershipId,
      version: task.version + 1,
    });
  }
  return { status: "ok" };
}

export interface TaskListRow {
  key: string;
  title: string;
  /** What a bulk change (S54) is checked against. */
  version: number;
  client: string | null;
  project: string | null;
  owner: string;
  /** Who assigned it (shown instead of the owner when grouped by assignee). */
  assignedBy: string;
  status: { name: string; category: TaskRecord["status"]["category"] };
  priority: TaskRecord["priority"];
  /** "15 Dec", or null without a due date. */
  due: string | null;
  /** Whole days past its due date while it is still open; absent otherwise. */
  late?: number;
  /** A Member or Guest watches it. */
  watching: boolean;
  approval: TaskLine["approvalState"];
  /** Tag names, in the order they were added. */
  tags: string[];
  /** Ticked and all checklist items (E08 S63); absent with no checklist. */
  checklist?: { done: number; total: number };
  /** "T-142" for a subtask (E08 S64): the marker's link. */
  parentKey?: string;
  /** Done and all subtasks of a parent; absent with none. */
  subtasks?: { done: number; total: number };
  /** The rule that made it (E08 S66); absent for a one-time task. */
  repeat?: {
    ruleId: string;
    words: string;
    stopped: boolean;
    /** The viewer may open the rule's page. */
    linked: boolean;
  };
  /** Set when an email created it (E10 S82); `triage` while it has no client. */
  email?: { triage: boolean };
  /** "Reported done" is raised and not yet decided (E10 S85); who and when (S86). */
  reportedDone?: { by: string; at: string; via: "email" | "WhatsApp" };
}

/** One heading of a grouped page and the rows of it that are on this page. */
export interface GroupSection {
  key: string | null;
  /** The heading, "No client" and the like included. */
  name: string;
  /** A project's client. */
  sub: string | null;
  /** The whole group's size after every filter, not just this page's part. */
  count: number;
  /** How many of its tasks are on earlier pages (more than 0: "continued"). */
  before: number;
  rows: TaskListRow[];
}

export interface TaskList {
  /** What was asked for; `page` below may be lower. */
  asked: ListQuery;
  page: number;
  pages: number;
  total: number;
  /** In group order when grouped. */
  rows: TaskListRow[];
  /** Set when grouped: the sections of `rows`, and how many groups in all. */
  grouping?: { by: GroupBy; sections: GroupSection[]; groups: number };
}

/** Which tasks the actor's list holds; null for a role with no list. */
export async function listFilter(
  actor: WorkActor,
  data: Pick<ScopedData, "clients">,
): Promise<TaskFilter | null> {
  switch (scopeFor(actor.role, "task.view")) {
    case "all":
      return {};
    case "assignedClients": {
      const clients = await data.clients.listManagedBy(actor.membershipId);
      return { clientIds: clients.map((client) => client.id) };
    }
    case "ownOrWatched":
      return { involving: actor.membershipId };
    default:
      // Client users have no staff list: the portal reads their company's
      // Shared tasks through src/server/portal.
      return null;
  }
}

/** One page of the tasks the actor may see. */
export async function listTasks(
  actor: WorkActor,
  query: { page?: unknown; order?: unknown },
  db?: Db,
): Promise<TaskList | null> {
  const data = forWorkspace(actor, db);
  const filter = await listFilter(actor, data);
  if (!filter) return null;
  return taskPage(data, filter, parseListQuery(query));
}

/**
 * One page of the tasks a filter holds. The filter comes from the caller, who
 * has built it from the viewer's own scope (listFilter, permittedFilter).
 * With `now`, the rows also say how many days late they are.
 */
export async function taskPage(
  data: Pick<ScopedData, "tasks">,
  filter: TaskFilter,
  asked: ListQuery,
  group: GroupBy | null = null,
  now?: Date,
): Promise<TaskList> {
  const today = now && localToday(now);
  if (group) return groupedPage(data, filter, asked, group, today);
  const total = await data.tasks.count(filter);
  const { page, pages, skip } = pageOf(total, asked.page);
  const lines = await data.tasks.page(filter, {
    latestFirst: asked.order === "latest",
    skip,
    take: PAGE_SIZE,
    watcherId: filter.involving,
  });
  return {
    asked,
    page,
    pages,
    total,
    rows: lines.map((line) => listRow(line, filter.involving, today)),
  };
}

/** Days past the due date of a task that is neither completed nor parked. */
function daysLate(line: TaskLine, today: Date): number {
  const { category } = line.status;
  if (!line.dueDate || category === "DONE" || category === "PARKED") return 0;
  return Math.max(0, daysBetween(line.dueDate, today));
}

/**
 * One line as a list row shows it (also the base of a Kanban card, S55, which
 * passes no `today` and marks lateness its own way).
 */
export const listRow = (
  line: TaskLine,
  involving?: string,
  today?: Date,
): TaskListRow => ({
  key: taskKey(line.number),
  title: line.title,
  version: line.version,
  client: line.client?.name ?? null,
  project: line.project?.name ?? null,
  owner: named(line.owner),
  assignedBy: named(line.assignedBy),
  status: { name: line.status.name, category: line.status.category },
  priority: line.priority,
  due: line.dueDate && shortDay(line.dueDate),
  ...(today && daysLate(line, today) > 0 ? { late: daysLate(line, today) } : {}),
  watching: line.watching,
  approval: line.approvalState,
  tags: line.tags,
  ...(line.checklist ? { checklist: line.checklist } : {}),
  ...(line.parentNumber ? { parentKey: taskKey(line.parentNumber) } : {}),
  ...(line.subtasks ? { subtasks: line.subtasks } : {}),
  ...(line.repeat ? { repeat: repeatOf(line, involving) } : {}),
  ...(line.email ? { email: line.email } : {}),
  ...(line.reportedDone
    ? {
        reportedDone: {
          by: line.reportedDone.by,
          at: moment(line.reportedDone.at),
          via: line.reportedDone.via === "WHATSAPP" ? ("WhatsApp" as const) : ("email" as const),
        },
      }
    : {}),
});

/**
 * The marker of a task a rule made (E08 S66). Its link goes to the rule page
 * when the viewer may open it: in a list of a Member's or Guest's own and
 * watched tasks (`involving`) only their own tasks lead to a rule they see.
 */
const repeatOf = (line: TaskLine, involving?: string) => ({
  ruleId: line.repeat!.ruleId,
  words: markerWords(line.repeat!),
  stopped: line.repeat!.stopped,
  linked: involving === undefined || line.ownerId === involving,
});

/**
 * One page of a grouped list (S51): the groups ordered by key, a task's place
 * inside its group by due date, 25 rows a page, so a group may continue across
 * pages. The heading counts come from one groupBy on the same filter as the
 * rows; if they do not add up to the filter's total, or a group yields fewer
 * rows than it should, this throws rather than draw a list whose headings and
 * rows disagree.
 */
async function groupedPage(
  data: Pick<ScopedData, "tasks">,
  filter: TaskFilter,
  asked: ListQuery,
  by: GroupBy,
  today?: Date,
): Promise<TaskList> {
  const [total, counted] = await Promise.all([
    data.tasks.count(filter),
    data.tasks.groupCounts(filter, by),
  ]);
  const ordered = orderGroups(by, counted);
  if (ordered.reduce((sum, group) => sum + group.count, 0) !== total) {
    throw new Error("The group counts do not add up to the task count.");
  }
  const { page, pages, skip } = pageOf(total, asked.page);
  const sections = await Promise.all(
    sliceGroups(ordered, skip, PAGE_SIZE).map(
      async ({ group, before, take }): Promise<GroupSection> => {
        const lines = await data.tasks.page(
          { ...filter, inGroup: { by, key: group.key } },
          {
            latestFirst: asked.order === "latest",
            skip: before,
            take,
            watcherId: filter.involving,
          },
        );
        if (lines.length !== take) {
          throw new Error("A group holds fewer tasks than it was counted with.");
        }
        return {
          key: group.key,
          name: groupName(by, group),
          sub: group.sub,
          count: group.count,
          before,
          rows: lines.map((line) => listRow(line, filter.involving, today)),
        };
      },
    ),
  );
  return {
    asked,
    page,
    pages,
    total,
    rows: sections.flatMap((section) => section.rows),
    grouping: { by, sections, groups: ordered.length },
  };
}
