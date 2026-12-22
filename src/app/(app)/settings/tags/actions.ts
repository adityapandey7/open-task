"use server";

// As for statuses: the action reads the actor itself, the work function checks
// settings.manage and what the browser sends, and `screen` is the membership the
// page was rendered for.
import { refresh } from "next/cache";
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import { removeUnusedTag } from "@/server/work/tag-settings";

export async function removeTag(screen: unknown, id: unknown) {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" as const };
  try {
    const result = await removeUnusedTag(actor, id);
    // A refusal stays on screen to be read; the browser then loads afresh.
    if (result.status !== "denied") refresh();
    return result;
  } catch (error) {
    logFailure("tag-remove-failed", error);
    return { status: "failed" as const };
  }
}
