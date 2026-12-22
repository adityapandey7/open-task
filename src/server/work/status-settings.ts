// Editing the workspace's statuses (S23). Every function checks settings.manage
// itself. Writes take the same workspace lock as task writes, so a task cannot
// be given a status that is going away. No Next.js imports.
import { postApprovalTarget } from "../../lib/approval-decision";
import {
  CATEGORIES,
  checkStatusName,
  insertionIndex,
  MAX_STATUSES,
  moved,
  removalBlock,
  type Category,
  type StatusRole,
} from "../../lib/status";
import {
  forWorkspace,
  NameTakenError,
  type ScopedData,
  type StatusRecord,
} from "../data";
import { can } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";
import { settleReport } from "./report-flag";
import { workspaceStatuses } from "./statuses";

/** What the person was looking at, so a stale page cannot overwrite. */
const revisionOf = (statuses: StatusRecord[]) =>
  JSON.stringify(statuses.map(({ id, name }) => [id, name]));

export interface StatusSettings {
  revision: string;
  statuses: {
    id: string;
    name: string;
    category: Category;
    role: StatusRole | null;
    tasks: number;
  }[];
}

/** Null for anyone who may not manage settings. */
export async function getStatusSettings(
  actor: WorkActor,
  db?: Db,
): Promise<StatusSettings | null> {
  if (!can(actor, "settings.manage")) return null;
  const data = forWorkspace(actor, db);
  const statuses = await workspaceStatuses(data);
  const counts = new Map(
    (await data.statuses.taskCounts()).map((c) => [c.statusId, c.count]),
  );
  return {
    revision: revisionOf(statuses),
    statuses: statuses.map(({ id, name, category, role }) => ({
      id,
      name,
      category,
      role,
      tasks: counts.get(id) ?? 0,
    })),
  };
}

/**
 * The status chosen for "After a client approves"; null if none was chosen, when
 * the first Completed one is used (postApprovalTarget says which). Read apart
 * from the list, so that only the setting fails with it (S118). Null for anyone
 * who may not manage settings.
 */
export async function getPostApprovalSetting(
  actor: WorkActor,
  db?: Db,
): Promise<{ chosenId: string | null } | null> {
  if (!can(actor, "settings.manage")) return null;
  const workspace = await forWorkspace(actor, db).workspace.get();
  return { chosenId: workspace.postApprovalStatusId };
}

type Refused =
  | { status: "denied" }
  /** The statuses are no longer what the page showed. Nothing was saved. */
  | { status: "changed" };

type NameRefused = { status: "invalid"; error: string };

const taken = (name: string): NameRefused => ({
  status: "invalid",
  error: `You already have a status called ${name}.`,
});

/** Runs `work` under the workspace lock, with the actor checked again. */
async function change<Result>(
  actor: WorkActor,
  revision: unknown,
  db: Db | undefined,
  work: (tx: ScopedData, statuses: StatusRecord[]) => Promise<Result>,
): Promise<Result | Refused> {
  if (!can(actor, "settings.manage")) return { status: "denied" };
  return forWorkspace(actor, db).transaction(
    async (tx): Promise<Result | Refused> => {
      await tx.tasks.holdNumbering();
      const asking = await tx.members.hold(actor.membershipId);
      if (asking?.deactivatedAt !== null || asking.role !== actor.role) {
        return { status: "denied" };
      }
      const statuses = await workspaceStatuses(tx);
      if (revisionOf(statuses) !== revision) return { status: "changed" };
      return work(tx, statuses);
    },
  );
}

/** Numbers the list 1, 2, 3... writing only what differs. */
async function renumber(
  tx: ScopedData,
  statuses: readonly (StatusRecord | null)[],
): Promise<void> {
  for (const [index, status] of statuses.entries()) {
    if (status && status.position !== index + 1) {
      await tx.statuses.place(status.id, index + 1);
    }
  }
}

// citext is the last word; this catches a clash the check above it missed.
async function orTaken<T>(name: string, work: Promise<T>) {
  try {
    return await work;
  } catch (error) {
    if (error instanceof NameTakenError) return taken(name);
    throw error;
  }
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export type AddStatusOutcome =
  Refused | NameRefused | { status: "limit" } | { status: "ok"; name: string };

export async function addStatus(
  actor: WorkActor,
  revision: unknown,
  input: { name: unknown; category: unknown },
  db?: Db,
): Promise<AddStatusOutcome> {
  if (!can(actor, "settings.manage")) return { status: "denied" };
  const check = checkStatusName(input.name);
  const category = CATEGORIES.find((value) => value === input.category);
  if (check.status === "malformed" || !category) {
    throw new TypeError("Not a status.");
  }
  if (check.status === "invalid") return check;
  const name = check.name;
  return orTaken(
    name,
    change(actor, revision, db, async (tx, statuses) => {
      if (statuses.length >= MAX_STATUSES) {
        return { status: "limit" } as const;
      }
      const clash = statuses.find((s) => sameName(s.name, name));
      if (clash) return taken(clash.name);
      const index = insertionIndex(statuses, category);
      // A gap is left where the new one goes.
      await renumber(tx, [
        ...statuses.slice(0, index),
        null,
        ...statuses.slice(index),
      ]);
      await tx.statuses.create({ name, category, position: index + 1 });
      return { status: "ok", name } as const;
    }),
  );
}

export type RenameStatusOutcome =
  Refused | NameRefused | { status: "ok"; name: string };

export async function renameStatus(
  actor: WorkActor,
  revision: unknown,
  id: unknown,
  value: unknown,
  db?: Db,
): Promise<RenameStatusOutcome> {
  if (!can(actor, "settings.manage")) return { status: "denied" };
  const check = checkStatusName(value);
  if (check.status === "malformed") throw new TypeError("Not a status name.");
  if (check.status === "invalid") return check;
  const name = check.name;
  return orTaken(
    name,
    change(actor, revision, db, async (tx, statuses) => {
      const status = statuses.find((s) => s.id === id);
      if (!status) return { status: "changed" } as const;
      const clash = statuses.find(
        (s) => s.id !== status.id && sameName(s.name, name),
      );
      if (clash) return taken(clash.name);
      await tx.statuses.rename(status.id, name);
      return { status: "ok", name } as const;
    }),
  );
}

export async function moveStatus(
  actor: WorkActor,
  revision: unknown,
  id: unknown,
  direction: unknown,
  db?: Db,
): Promise<Refused | { status: "ok" }> {
  if (!can(actor, "settings.manage")) return { status: "denied" };
  if (direction !== "up" && direction !== "down") {
    throw new TypeError("Not a direction.");
  }
  return change(actor, revision, db, async (tx, statuses) => {
    const status = statuses.find((s) => s.id === id);
    if (!status) return { status: "changed" } as const;
    await renumber(tx, moved(statuses, status.id, direction));
    return { status: "ok" } as const;
  });
}

export type RemoveStatusOutcome =
  | Refused
  /** Tasks move to it after a client approves: another must be chosen first. */
  | { status: "post-approval"; name: string }
  /** The only status of its category. */
  | { status: "last-in-category" }
  /** The only status with a role, such as the one tasks are sent to review in. */
  | { status: "last-with-role"; role: StatusRole }
  /** Tasks use it and no replacement was chosen. */
  | { status: "needs-replacement" }
  | { status: "ok"; name: string; moved: number; to: string | null };

/**
 * Removes a status, first moving its tasks to the replacement: all or nothing,
 * with an activity entry and a new version for each task moved.
 */
export async function removeStatus(
  actor: WorkActor,
  revision: unknown,
  id: unknown,
  replacementId: unknown,
  db?: Db,
): Promise<RemoveStatusOutcome> {
  return change(
    actor,
    revision,
    db,
    async (tx, statuses): Promise<RemoveStatusOutcome> => {
      const status = statuses.find((s) => s.id === id);
      if (!status) return { status: "changed" };
      const chosen = (await tx.workspace.get()).postApprovalStatusId;
      if (postApprovalTarget(statuses, chosen)?.id === status.id) {
        return { status: "post-approval", name: status.name };
      }
      const block = removalBlock(statuses, status.id);
      if (block === "last-in-category") return { status: block };
      if (block === "last-with-role" && status.role) {
        return { status: block, role: status.role };
      }
      const tasks = await tx.tasks.withStatus(status.id);
      let to: string | null = null;
      if (tasks.length > 0) {
        if (!replacementId) return { status: "needs-replacement" };
        const next = statuses.find((s) => s.id === replacementId);
        if (!next || next.id === status.id) return { status: "changed" };
        to = next.name;
        for (const version of new Set(tasks.map((task) => task.version))) {
          await tx.tasks.moveStatus(status.id, version, next.id);
        }
        // In one write, however many tasks there are.
        await tx.activity.append(
          tasks.map((task) => ({
            entityType: "task",
            entityId: task.id,
            actorId: actor.membershipId,
            source: "APP",
            field: "status",
            oldValue: status.name,
            newValue: next.name,
          })),
        );
        // A completed task keeps no "Reported done" flag (E10 S131), as when
        // someone completes it.
        if (next.category === "DONE") {
          for (const task of tasks) {
            if (task.reported) {
              await settleReport(tx, actor.membershipId, task.id, "cleared");
            }
          }
        }
      }
      await tx.statuses.remove(status.id);
      await renumber(
        tx,
        statuses.filter((s) => s.id !== status.id),
      );
      return { status: "ok", name: status.name, moved: tasks.length, to };
    },
  );
}

export type PostApprovalOutcome =
  Refused | { status: "ok"; name: string; completed: boolean };

/**
 * Chooses the status a task moves to after a client approves it. Any status
 * may be chosen; only later approvals are affected. `revision` is the list the
 * page showed, so that a status removed meanwhile is not chosen.
 */
export async function setPostApprovalStatus(
  actor: WorkActor,
  revision: unknown,
  id: unknown,
  db?: Db,
): Promise<PostApprovalOutcome> {
  if (!can(actor, "settings.manage")) return { status: "denied" };
  if (typeof id !== "string") throw new TypeError("Not a status.");
  return change(
    actor,
    revision,
    db,
    async (tx, statuses): Promise<PostApprovalOutcome> => {
      const status = statuses.find((s) => s.id === id);
      if (!status) return { status: "changed" };
      await tx.workspace.update({ postApprovalStatusId: status.id });
      return {
        status: "ok",
        name: status.name,
        completed: status.category === "DONE",
      };
    },
  );
}
