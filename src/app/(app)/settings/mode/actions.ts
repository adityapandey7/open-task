"use server";

// As for statuses: the action reads the actor itself, the work function checks
// settings.manage (and the database again), and `screen` is the membership the
// page was rendered for.
import { refresh } from "next/cache";
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import { dismissModeNotice } from "@/server/work/template-setup";
import { setWorkspaceMode } from "@/server/work/workspace-mode";

/** Dismisses the viewer's own template notice (E09 S71). */
export async function dismissTemplateNotice(
  screen: unknown,
  id: unknown,
): Promise<Awaited<ReturnType<typeof dismissModeNotice>> | Stopped> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    const result = await dismissModeNotice(actor, id, new Date());
    if (result.status !== "denied") refresh();
    return result;
  } catch (error) {
    logFailure("mode-notice-dismiss-failed", error);
    return { status: "failed" };
  }
}

type Stopped = { status: "stale" } | { status: "failed" };

export async function saveWorkspaceMode(
  screen: unknown,
  advanced: unknown,
): Promise<Awaited<ReturnType<typeof setWorkspaceMode>> | Stopped> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    const result = await setWorkspaceMode(actor, advanced);
    if (result.status === "ok") refresh();
    return result;
  } catch (error) {
    logFailure("workspace-mode-save-failed", error);
    return { status: "failed" };
  }
}
