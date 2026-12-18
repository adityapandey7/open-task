// A task's checklist (E08 S63). Reading is for anyone who may see the task as
// staff; every change is checked again inside its own transaction, logged in
// it, and never touches the task's status or sends a notification. A Client
// has no checklist at all: the portal does not read this file. No Next.js
// imports.
import {
  CHECKLIST_MAX_ITEMS,
  checkItemText,
  EMPTY_TO_EDIT,
} from "../../lib/checklist";
import { taskNumber } from "../../lib/task";
import { forWorkspace, type ScopedData } from "../data";
import { failReadForTest } from "../jobs/test-clock";
import { can } from "../policy/permissions";
import { recordChanges, type Change } from "./activity";
import type { Db, WorkActor } from "./actor";
import { findVisibleTask, holdVisibleTask, type HeldTask } from "./tasks";

export interface ChecklistItemView {
  id: string;
  text: string;
  done: boolean;
}

export interface ChecklistView {
  /** In the order added. */
  items: ChecklistItemView[];
  /** Whether this person may add, tick, edit and remove. */
  edit: boolean;
}

/** An item as it was before it was removed: what an Undo puts back. */
export interface RemovedItem {
  text: string;
  done: boolean;
  position: number;
}

export type ChecklistOutcome =
  /** No such task for this person (any more), or they may not edit it. */
  | { status: "denied" }
  | { status: "invalid"; error: string }
  /** At 50 items; the list as it is. */
  | { status: "full"; view: ChecklistView }
  /** The item is not on the list any more (someone removed it); the list as it is. */
  | { status: "gone"; view: ChecklistView }
  | { status: "ok"; view: ChecklistView; added?: string; removed?: RemovedItem };

async function viewOf(
  data: Pick<ScopedData, "checklist">,
  taskId: string,
  edit: boolean,
): Promise<ChecklistView> {
  const items = await data.checklist.list(taskId);
  return {
    items: items.map(({ id, text, done }) => ({ id, text, done })),
    edit,
  };
}

/** The checklist of a task the actor may see; null for anyone else. */
export async function getChecklist(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<ChecklistView | null> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found) return null;
  const view = await viewOf(
    data,
    found.task.id,
    can(actor, "checklist.edit", found.facts),
  );
  // Under the e2e flag only: an item with this text makes the read fail, so a
  // test can see the load-failed state and Retry (RETRO E04 #5).
  for (const item of view.items) failReadForTest(item.text);
  return view;
}

/** Runs one change for someone who may edit this task's checklist. */
async function editing(
  actor: WorkActor,
  key: unknown,
  db: Db | undefined,
  change: (
    held: HeldTask,
    tx: ScopedData,
    done: (outcome?: Partial<{ added: string; removed: RemovedItem }>) => Promise<ChecklistOutcome>,
    log: (change: Change) => Promise<void>,
  ) => Promise<ChecklistOutcome>,
): Promise<ChecklistOutcome> {
  const number = taskNumber(key);
  if (number === null) return { status: "denied" };
  return forWorkspace(actor, db).transaction(async (tx) => {
    const held = await holdVisibleTask(actor, number, tx);
    if (!held || !can(actor, "checklist.edit", held.facts)) {
      return { status: "denied" as const };
    }
    return change(
      held,
      tx,
      async (extra) => ({
        status: "ok" as const,
        view: await viewOf(tx, held.task.id, true),
        ...extra,
      }),
      (change) =>
        recordChanges(
          tx,
          { actorId: actor.membershipId, source: "APP" },
          { entityType: "task", entityId: held.task.id },
          [change],
        ),
    );
  });
}

const refused = (status: "full" | "gone") => async (
  tx: ScopedData,
  held: HeldTask,
): Promise<ChecklistOutcome> => ({
  status,
  view: await viewOf(tx, held.task.id, true),
});

export async function addChecklistItem(
  actor: WorkActor,
  key: unknown,
  text: unknown,
  db?: Db,
): Promise<ChecklistOutcome> {
  const checked = checkItemText(text);
  if (checked.status === "malformed") throw new TypeError("Not a step.");
  return editing(actor, key, db, async (held, tx, done, log) => {
    // The limit message goes first, as for tags.
    if ((await tx.checklist.count(held.task.id)) >= CHECKLIST_MAX_ITEMS) {
      return refused("full")(tx, held);
    }
    if (checked.status === "invalid") return checked;
    const item = await tx.checklist.add(held.task.id, checked.value);
    await log({ field: "checklist", oldValue: null, newValue: item.text });
    return done({ added: item.id });
  });
}

export async function tickChecklistItem(
  actor: WorkActor,
  key: unknown,
  id: unknown,
  ticked: unknown,
  db?: Db,
): Promise<ChecklistOutcome> {
  if (typeof id !== "string" || typeof ticked !== "boolean") {
    throw new TypeError("Not a tick.");
  }
  return editing(actor, key, db, async (held, tx, done, log) => {
    const item = await tx.checklist.find(held.task.id, id);
    if (!item) return refused("gone")(tx, held);
    if (item.done !== ticked) {
      await tx.checklist.setDone(held.task.id, id, ticked, new Date());
      await log({
        field: "checklistTick",
        oldValue: null,
        newValue: `${ticked ? "done" : "open"}:${item.text}`,
      });
    }
    return done();
  });
}

export async function editChecklistItem(
  actor: WorkActor,
  key: unknown,
  id: unknown,
  text: unknown,
  db?: Db,
): Promise<ChecklistOutcome> {
  if (typeof id !== "string") throw new TypeError("Not an item.");
  const checked = checkItemText(text, EMPTY_TO_EDIT);
  if (checked.status === "malformed") throw new TypeError("Not a step.");
  return editing(actor, key, db, async (held, tx, done, log) => {
    const item = await tx.checklist.find(held.task.id, id);
    if (!item) return refused("gone")(tx, held);
    if (checked.status === "invalid") return checked;
    if (item.text !== checked.value) {
      await tx.checklist.setText(held.task.id, id, checked.value);
      await log({
        field: "checklist",
        oldValue: item.text,
        newValue: checked.value,
      });
    }
    return done();
  });
}

export async function removeChecklistItem(
  actor: WorkActor,
  key: unknown,
  id: unknown,
  db?: Db,
): Promise<ChecklistOutcome> {
  if (typeof id !== "string") throw new TypeError("Not an item.");
  return editing(actor, key, db, async (held, tx, done, log) => {
    const item = await tx.checklist.find(held.task.id, id);
    if (!item) return refused("gone")(tx, held);
    await tx.checklist.remove(held.task.id, id);
    await log({ field: "checklist", oldValue: item.text, newValue: null });
    return done({
      removed: { text: item.text, done: item.done, position: item.position },
    });
  });
}

/** An Undo: puts a removed item back in its old place, with its tick state. */
export async function restoreChecklistItem(
  actor: WorkActor,
  key: unknown,
  removed: unknown,
  db?: Db,
): Promise<ChecklistOutcome> {
  const shape = removed as Partial<RemovedItem> | null;
  const checked = checkItemText(shape?.text);
  if (
    typeof removed !== "object" ||
    removed === null ||
    checked.status === "malformed" ||
    typeof shape?.done !== "boolean" ||
    !Number.isSafeInteger(shape.position) ||
    (shape.position as number) < 0 ||
    (shape.position as number) > 1_000_000
  ) {
    throw new TypeError("Not a removed item.");
  }
  return editing(actor, key, db, async (held, tx, done, log) => {
    if ((await tx.checklist.count(held.task.id)) >= CHECKLIST_MAX_ITEMS) {
      return refused("full")(tx, held);
    }
    if (checked.status === "invalid") return checked;
    const item = await tx.checklist.restore(held.task.id, {
      text: checked.value,
      done: shape.done as boolean,
      position: shape.position as number,
    });
    await log({ field: "checklist", oldValue: null, newValue: item.text });
    return done({ added: item.id });
  });
}
