// One task for each client at once (S24). The copies are ordinary tasks with no
// link between them. No Next.js imports.
import { checkTask, taskKey, type TaskErrors } from "../../lib/task";
import {
  forWorkspace,
  type ClientRecord,
  type NewTask,
  type ScopedData,
} from "../data";
import { notifyAssigned } from "../notify/events";
import { can, scopeFor } from "../policy/permissions";
import { changesBetween } from "./activity";
import type { Db, WorkActor } from "./actor";
import { defaultStatus, workspaceStatuses } from "./statuses";
import { findVisibleTask, GONE, logged, mayEverOwn, orNull } from "./tasks";

/**
 * Remembers what one request made, in the activity log under its own type, so
 * that a repeated request makes no extra copies.
 */
const SPLIT = "task-split";

const REQUEST_ID = /^[0-9a-f]{32}$/;

export interface SplitTask {
  key: string;
  client: string;
}

export type SplitOutcome =
  | { status: "denied" }
  /** Nothing was created. */
  | { status: "invalid"; errors: TaskErrors }
  /** The clients are not the ones that were confirmed. Nothing was created. */
  | { status: "changed"; clients: { id: string; name: string }[] }
  | { status: "ok" };

const mayCreateForAll = (actor: WorkActor) => {
  const scope = scopeFor(actor.role, "task.create");
  return scope === "all" || scope === "assignedClients";
};

/** Every client of an Admin's workspace, or a Manager's own. Held. */
async function targets(
  actor: WorkActor,
  tx: ScopedData,
): Promise<ClientRecord[]> {
  if (scopeFor(actor.role, "task.create") === "all") return tx.clients.list();
  await tx.clients.holdManagedBy(actor.membershipId);
  return tx.clients.listManagedBy(actor.membershipId);
}

async function madeBy(
  actor: WorkActor,
  requestId: string,
  data: Pick<ScopedData, "activity">,
): Promise<SplitTask[] | null> {
  const [entry] = await data.activity.listFor(SPLIT, requestId);
  return entry?.actorId === actor.membershipId && entry.newValue
    ? (JSON.parse(entry.newValue) as SplitTask[])
    : null;
}

/**
 * Creates the copies and their activity entries, all or nothing. `confirmed` is
 * the list of client ids the person was shown.
 */
export async function createForAllClients(
  actor: WorkActor,
  input: unknown,
  confirmed: unknown,
  requestId: unknown,
  db?: Db,
): Promise<SplitOutcome> {
  if (!mayCreateForAll(actor)) return { status: "denied" };
  const checked = checkTask({
    ...(input as object),
    clientId: "",
    projectId: "",
  });
  if (
    checked.status === "malformed" ||
    !Array.isArray(confirmed) ||
    typeof requestId !== "string" ||
    !REQUEST_ID.test(requestId)
  ) {
    throw new TypeError("Not a task for all clients.");
  }
  if (checked.status === "invalid") return checked;
  const { values } = checked;

  return forWorkspace(actor, db).transaction(
    async (tx): Promise<SplitOutcome> => {
      // First, as every task write does.
      await tx.tasks.holdNumbering();
      const asking = await tx.members.hold(actor.membershipId);
      if (asking?.deactivatedAt !== null || asking.role !== actor.role) {
        return { status: "denied" };
      }
      if (await madeBy(actor, requestId, tx)) return { status: "ok" };

      const clients = await targets(actor, tx);
      if (clients.length === 0) return { status: "denied" };
      const ids = new Set(clients.map((client) => client.id));
      if (
        new Set(confirmed).size !== ids.size ||
        !confirmed.every((id) => ids.has(id as string))
      ) {
        return {
          status: "changed",
          clients: clients.map(({ id, name }) => ({ id, name })),
        };
      }

      // One owner for every copy: not a Guest, and a Manager only if they are
      // assigned to all of these clients.
      const errors: TaskErrors = {};
      const owner = await orNull(tx.members.hold(values.ownerId));
      let ownsAll = !!owner && mayEverOwn(owner) && owner.role !== "GUEST";
      if (owner && ownsAll && owner.role === "MANAGER") {
        await tx.clients.holdManagedBy(owner.id);
        const managed = new Set(
          (await tx.clients.listManagedBy(owner.id)).map((c) => c.id),
        );
        ownsAll = clients.every((client) => managed.has(client.id));
      }
      if (!ownsAll) errors.ownerId = GONE.ownerId;
      const statuses = await workspaceStatuses(tx);
      const status = values.statusId
        ? statuses.find((s) => s.id === values.statusId)
        : defaultStatus(statuses);
      if (!status) errors.statusId = GONE.statusId;
      if (!ownsAll || !status) return { status: "invalid", errors };

      // The role table has the last word. A Manager's targets are theirs.
      const facts = {
        inAssignedClient: true,
        isTaskOwner: values.ownerId === actor.membershipId,
      };
      if (
        !can(actor, "task.create", facts) ||
        !can(actor, "task.assign", facts)
      ) {
        return { status: "denied" };
      }

      const first = await tx.tasks.reserveNumbers(clients.length);
      const tasks: NewTask[] = clients.map((client, index) => ({
        number: first + index,
        title: values.title,
        description: values.description,
        clientId: client.id,
        projectId: null,
        ownerId: values.ownerId,
        assignedById: actor.membershipId,
        statusId: status.id,
        priority: values.priority,
        visibility: "INTERNAL",
        startDate: values.startDate,
        dueDate: values.dueDate,
      }));
      const made = new Map(
        (await tx.tasks.createMany(tasks)).map((t) => [t.number, t.id]),
      );
      const origin = {
        actorId: actor.membershipId,
        source: "APP" as const,
      };
      await tx.activity.append([
        ...tasks.flatMap((task, index) =>
          changesBetween(
            {},
            logged(task, {
              client: clients[index].name,
              project: null,
              status: status.name,
            }),
          ).map((change) => ({
            ...change,
            ...origin,
            entityType: "task",
            entityId: made.get(task.number)!,
          })),
        ),
        {
          ...origin,
          entityType: SPLIT,
          entityId: requestId,
          field: "created",
          oldValue: null,
          newValue: JSON.stringify(
            tasks.map((task, index) => ({
              key: taskKey(task.number),
              client: clients[index].name,
            })),
          ),
        },
      ]);
      // One notice per copy (each is its own task), nothing if it is theirs.
      if (values.ownerId !== actor.membershipId) {
        for (const task of tasks) {
          await notifyAssigned(tx, {
            taskId: made.get(task.number)!,
            ownerId: values.ownerId,
            actorId: actor.membershipId,
            version: 0,
          });
        }
      }
      return { status: "ok" };
    },
  );
}

/**
 * What the actor's own request created, as far as they may still see it. Null
 * for anything else.
 */
export async function getSplit(
  actor: WorkActor,
  requestId: unknown,
  db?: Db,
): Promise<SplitTask[] | null> {
  if (!mayCreateForAll(actor)) return null;
  if (typeof requestId !== "string" || !REQUEST_ID.test(requestId)) return null;
  const data = forWorkspace(actor, db);
  const made = await madeBy(actor, requestId, data);
  if (!made) return null;
  const visible: SplitTask[] = [];
  for (const task of made) {
    if (await findVisibleTask(actor, task.key, data)) visible.push(task);
  }
  return visible.length > 0 ? visible : null;
}
