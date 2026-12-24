// Seeds the `workspace.delete` job (E11 S145) for each deletion that has something
// to do now. The every-minute scheduler call does it, like the ticks. The handler
// is src/server/auth/workspace-deletion.ts, which only auth and identity may use.
import type { PrismaClient } from "../../generated/prisma/client";
import { DAY_MS, DELETE_WORKSPACE_JOB, deletionJobKey } from "../../lib/workspace-deletion";
import { defaultDbClient } from "../db";
import { enqueueJobs } from "./index";

/**
 * A reminder or a deletion that is due; files that are left; a workspace that a
 * backup brought back; and for a day after the deletion, to take away what was
 * still being written then. Idempotent; returns how many jobs were made.
 */
export async function seedWorkspaceDeletions(
  now: Date,
  db: PrismaClient = defaultDbClient(),
): Promise<number> {
  const dayAgo = new Date(now.getTime() - DAY_MS);
  const deleted = await db.workspaceDeletion.findMany({
    where: { deletedAt: { not: null } },
    select: { workspaceId: true },
  });
  const isBack = await db.workspace.findMany({
    where: { id: { in: deleted.map(({ workspaceId }) => workspaceId) } },
    select: { id: true },
  });
  const due = await db.workspaceDeletion.findMany({
    where: {
      OR: [
        { deletedAt: null, remindedAt: null, dueAt: { lte: new Date(now.getTime() + DAY_MS) } },
        { deletedAt: null, remindedAt: { not: null }, dueAt: { lte: now } },
        { deletedAt: { gt: dayAgo } },
        { deletedAt: { not: null }, NOT: { filesLeft: { isEmpty: true } } },
        { workspaceId: { in: isBack.map(({ id }) => id) }, deletedAt: { not: null } },
      ],
    },
    select: { workspaceId: true },
  });
  return enqueueJobs(
    // Without a workspace: the job outlives it.
    due.map(({ workspaceId }) => ({
      kind: DELETE_WORKSPACE_JOB,
      dedupeKey: deletionJobKey(workspaceId, now),
      runAt: now,
      payload: { workspaceId },
    })),
    db,
  );
}
