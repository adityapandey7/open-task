"use server";

// What the Activity page asks of the server: the next page of the log. The
// actor is read here, never taken from the page; `screen` is the membership the
// page was rendered for, so that someone else signing in on the same browser is
// told to reload.
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import { getPortalActivity } from "@/server/portal/read";

export async function loadActivity(screen: unknown, cursor: unknown) {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" } as const;
  try {
    const page = await getPortalActivity(actor, cursor);
    // Not a cursor of the log, or no longer a client user: reload and see.
    return page
      ? ({ status: "ok", page } as const)
      : ({ status: "denied" } as const);
  } catch (error) {
    logFailure("portal-activity-action-failed", error);
    return { status: "failed" } as const;
  }
}
