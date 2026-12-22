// The workspace's tags in Settings (S107): how many tasks use each, and removing
// one that none uses. Both functions check settings.manage themselves. No
// Next.js imports.
import { forWorkspace } from "../data";
import { can } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";

export interface TagUse {
  id: string;
  name: string;
  /** Every task that has it, completed ones too. */
  tasks: number;
}

/** A to Z; null for anyone who may not manage settings. */
export async function getTagSettings(
  actor: WorkActor,
  db?: Db,
): Promise<TagUse[] | null> {
  if (!can(actor, "settings.manage")) return null;
  const { tags } = forWorkspace(actor, db);
  const [all, used] = await Promise.all([tags.list(), tags.taskCounts()]);
  const counts = new Map(used.map(({ tagId, count }) => [tagId, count]));
  return all.map((tag) => ({ ...tag, tasks: counts.get(tag.id) ?? 0 }));
}

export type RemoveUnusedTagOutcome =
  | { status: "denied" }
  /** Tasks have it by now. Nothing was removed. */
  | { status: "used"; tasks: number }
  /** It is gone, also when someone else had removed it first. */
  | { status: "removed" };

/**
 * Removes a tag no task uses. The tag is locked before its tasks are counted,
 * and adding it to a task locks it too (`tags.ensure`), so one waits for the
 * other. A tag of another workspace is not found, and reads as gone already.
 */
export async function removeUnusedTag(
  actor: WorkActor,
  id: unknown,
  db?: Db,
): Promise<RemoveUnusedTagOutcome> {
  if (!can(actor, "settings.manage")) return { status: "denied" };
  if (typeof id !== "string") throw new TypeError("Not a tag.");
  return forWorkspace(actor, db).transaction(
    async (tx): Promise<RemoveUnusedTagOutcome> => {
      const asking = await tx.members.hold(actor.membershipId);
      if (asking?.deactivatedAt !== null || asking.role !== actor.role) {
        return { status: "denied" };
      }
      const tag = await tx.tags.hold(id);
      if (!tag) return { status: "removed" };
      const tasks = await tx.tasks.count({ inTags: [tag.id] });
      if (tasks > 0) return { status: "used", tasks };
      await tx.tags.remove(tag.id);
      return { status: "removed" };
    },
  );
}
