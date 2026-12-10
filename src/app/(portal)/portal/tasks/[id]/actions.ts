"use server";

// What the portal's task page asks of the server. The actor is read here, never
// taken from the page; `screen` is the membership the page was rendered for, so
// that someone else signing in on the same browser is told to reload.
import { revalidatePath } from "next/cache";
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import type { WorkActor } from "@/server/work/actor";
import { getPortalComments } from "@/server/portal/read";
import { decidePortalApproval, postPortalComment } from "@/server/portal/write";

async function asViewer<T>(
  screen: unknown,
  call: (actor: WorkActor) => Promise<T>,
) {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" } as const;
  try {
    return await call(actor);
  } catch (error) {
    logFailure("portal-task-action-failed", error);
    return { status: "failed" } as const;
  }
}

export async function postComment(
  screen: unknown,
  key: unknown,
  input: unknown,
) {
  return asViewer(screen, (actor) => postPortalComment(actor, key, input));
}

/**
 * Approve or request changes. The portal layout is revalidated too, so that the
 * count on the Approvals link is right on the next client-side navigation.
 */
export async function decideApproval(
  screen: unknown,
  key: unknown,
  approvalId: unknown,
  input: unknown,
) {
  const result = await asViewer(screen, (actor) =>
    decidePortalApproval(actor, key, approvalId, input),
  );
  if (result.status !== "stale" && result.status !== "failed") {
    revalidatePath("/portal", "layout");
  }
  return result;
}

export async function loadComments(
  screen: unknown,
  key: unknown,
  beforeId?: unknown,
) {
  return asViewer(screen, async (actor) => {
    const page = await getPortalComments(actor, key, beforeId);
    return page
      ? ({ status: "ok", page } as const)
      : ({ status: "denied" } as const);
  });
}
