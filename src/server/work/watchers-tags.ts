// Watchers and tags (S18). Each add or remove is checked again inside its own
// transaction and logged in it. No Next.js imports.
import { checkTag, TAGS_PER_TASK, TOO_MANY_TAGS } from "../../lib/task-activity";
import { taskNumber } from "../../lib/task";
import { forWorkspace, NotFoundError, type ScopedData } from "../data";
import { can } from "../policy/permissions";
import { recordChanges, type Change } from "./activity";
import type { Db, WorkActor } from "./actor";
import { holdVisibleTask, type HeldTask } from "./tasks";

export type EditRefusal =
  /** No such task for this actor (any more), or they may not edit it. */
  { status: "denied" };

export type WatcherOutcome =
  | EditRefusal
  /** The same for every reason, so that nothing is revealed. */
  | { status: "cannot-watch" }
  | { status: "ok" };

export type TagOutcome =
  | EditRefusal
  | { status: "invalid"; error: string }
  | { status: "ok"; name: string };

/** Runs one change for someone who may edit this task's watchers and tags. */
async function editing<T>(
  actor: WorkActor,
  key: unknown,
  db: Db,
  change: (held: HeldTask, tx: ScopedData) => Promise<T>,
): Promise<T | EditRefusal> {
  const number = taskNumber(key);
  if (number === null) return { status: "denied" };
  return forWorkspace(actor, db).transaction(async (tx) => {
    const held = await holdVisibleTask(actor, number, tx);
    if (!held || !can(actor, "task.editWatchersTags", held.facts)) {
      return { status: "denied" as const };
    }
    return change(held, tx);
  });
}

const log = (
  actor: WorkActor,
  held: HeldTask,
  tx: ScopedData,
  change: Change,
) =>
  recordChanges(
    tx,
    { actorId: actor.membershipId, source: "APP" },
    { entityType: "task", entityId: held.task.id },
    [change],
  );

export async function addWatcher(
  actor: WorkActor,
  key: unknown,
  membershipId: unknown,
  db?: Db,
): Promise<WatcherOutcome> {
  return editing(actor, key, db, async (held, tx): Promise<WatcherOutcome> => {
    const { task } = held;
    let person = null;
    try {
      person = await tx.members.hold(membershipId as string);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
    if (
      !person ||
      person.deactivatedAt !== null ||
      person.id === task.ownerId ||
      // Would watching let them see it? Never for a Client, and for a Manager
      // only on their own client's tasks.
      !can(person, "task.view", {
        isWatcher: true,
        inAssignedClient:
          task.clientId !== null &&
          (await tx.clients.holdManager(task.clientId, person.id)),
      })
    ) {
      return { status: "cannot-watch" };
    }
    if (await tx.watchers.add(task.id, person.id)) {
      await log(actor, held, tx, {
        field: "watcher",
        oldValue: null,
        newValue: person.id,
      });
    }
    return { status: "ok" };
  });
}

export async function removeWatcher(
  actor: WorkActor,
  key: unknown,
  membershipId: unknown,
  db?: Db,
): Promise<WatcherOutcome> {
  return editing(actor, key, db, async (held, tx): Promise<WatcherOutcome> => {
    const id = held.watcherIds.find((watcher) => watcher === membershipId);
    if (id && (await tx.watchers.remove(held.task.id, id))) {
      await log(actor, held, tx, {
        field: "watcher",
        oldValue: id,
        newValue: null,
      });
    }
    return { status: "ok" };
  });
}

export async function addTag(
  actor: WorkActor,
  key: unknown,
  input: unknown,
  db?: Db,
): Promise<TagOutcome> {
  const checked = checkTag(input);
  if (checked.status === "malformed") throw new TypeError("Not a tag.");
  return editing(actor, key, db, async (held, tx): Promise<TagOutcome> => {
    const on = await tx.tags.onTask(held.task.id);
    // The limit message replaces the length message.
    const lower = checked.status === "ok" ? checked.value.toLowerCase() : null;
    const already = on.find((tag) => tag.name.toLowerCase() === lower);
    if (already) return { status: "ok", name: already.name };
    if (on.length >= TAGS_PER_TASK) {
      return { status: "invalid", error: TOO_MANY_TAGS };
    }
    if (checked.status === "invalid") return checked;
    const tag = await tx.tags.ensure(checked.value);
    // The database's idea of "ignoring case" has the last word.
    if (!on.some(({ id }) => id === tag.id)) {
      await tx.tags.attach(held.task.id, tag.id);
      await log(actor, held, tx, {
        field: "tag",
        oldValue: null,
        newValue: tag.name,
      });
    }
    return { status: "ok", name: tag.name };
  });
}

export async function removeTag(
  actor: WorkActor,
  key: unknown,
  tagId: unknown,
  db?: Db,
): Promise<TagOutcome> {
  return editing(actor, key, db, async (held, tx): Promise<TagOutcome> => {
    const tag = (await tx.tags.onTask(held.task.id)).find(
      ({ id }) => id === tagId,
    );
    if (tag) {
      await tx.tags.detach(held.task.id, tag.id);
      await log(actor, held, tx, {
        field: "tag",
        oldValue: tag.name,
        newValue: null,
      });
    }
    return { status: "ok", name: tag?.name ?? "" };
  });
}
