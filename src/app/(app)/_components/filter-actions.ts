"use server";

// The filter sheet's "Show N tasks": how many tasks a set of ticks holds for
// this viewer. Reads only; the viewer's own scope applies as on the page. On My
// Work (S52) the count is of its own base list, not of every task.
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import { countMyWork } from "@/server/work/my-work";
import { countMatching } from "@/server/work/task-query";

export async function countTasks(
  screen: unknown,
  search: unknown,
  surface?: unknown,
) {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" } as const;
  try {
    const params = new URLSearchParams(
      typeof search === "string" ? search.slice(0, 4000) : "",
    );
    const count =
      surface === "MY_WORK"
        ? await countMyWork(actor, params, new Date())
        : await countMatching(actor, params, new Date());
    if (count === null) return { status: "stale" } as const;
    return { status: "ok", count } as const;
  } catch (error) {
    logFailure("task-action-failed", error);
    return { status: "failed" } as const;
  }
}
