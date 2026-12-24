"use server";

// The Delete workspace page's calls (E11 S146). Each reads the actor itself (a lost
// session is answered, not redirected, so the page can say so), and `screen` is the
// membership the page was rendered for. The server functions check the role again.
import { refresh } from "next/cache";
import { getActor } from "@/server/auth/session";
import {
  cancelWorkspaceDeletion,
  planWorkspaceDeletion,
  type CancelOutcome,
  type PlanOutcome,
} from "@/server/auth/workspace-deletion";
import { logFailure } from "@/server/log";

type Stopped =
  | { status: "signed-out" }
  | { status: "stale-screen" }
  | { status: "failed" };

async function who(screen: unknown) {
  const actor = await getActor();
  if (!actor) return { stopped: { status: "signed-out" } as Stopped };
  if (actor.role === "CLIENT" || screen !== actor.membershipId) {
    return { stopped: { status: "stale-screen" } as Stopped };
  }
  return { actor };
}

export async function planDeletionAction(
  screen: unknown,
  typedName: unknown,
): Promise<PlanOutcome | Stopped> {
  const asked = await who(screen);
  if (!asked.actor) return asked.stopped;
  try {
    const result = await planWorkspaceDeletion(asked.actor, typedName);
    // Also draws the notice above every page.
    if (result.status === "planned" || result.status === "already") refresh();
    return result;
  } catch (error) {
    logFailure("workspace-deletion-not-planned", error);
    return { status: "failed" };
  }
}

export async function cancelDeletionAction(screen: unknown): Promise<CancelOutcome | Stopped> {
  const asked = await who(screen);
  if (!asked.actor) return asked.stopped;
  try {
    const result = await cancelWorkspaceDeletion(asked.actor);
    if (result.status !== "forbidden") refresh();
    return result;
  } catch (error) {
    logFailure("workspace-deletion-not-cancelled", error);
    return { status: "failed" };
  }
}
