"use server";

// The bulk bar's one request (S54). As elsewhere: the action reads the actor
// itself, `screen` is the membership the page was drawn for, and the work
// function checks the role and every task on its own.
import { refresh } from "next/cache";
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import { bulkUpdate } from "@/server/work/bulk";

export async function applyBulk(
  screen: unknown,
  items: unknown,
  change: unknown,
  confirmCompleted: unknown,
) {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" } as const;
  try {
    const result = await bulkUpdate(actor, items, change, {
      confirmCompleted: confirmCompleted === true,
    });
    // The rows come back with their new values and versions.
    if (result.status === "ok" && result.updated.length > 0) refresh();
    return result;
  } catch (error) {
    logFailure("bulk-edit-failed", error);
    return { status: "failed" } as const;
  }
}
