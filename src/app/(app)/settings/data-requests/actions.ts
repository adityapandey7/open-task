"use server";

// The Personal data requests pages' calls (E11 S93). Each reads the actor itself
// (a lost session is answered, not redirected, so the page can say so), and
// `screen` is the membership the page was rendered for. The server functions
// check the role again, and the person is always an id of this workspace, never
// a user id.
import { readChoice } from "@/lib/data-requests";
import { getActor } from "@/server/auth/session";
import {
  eraseSubject,
  previewErasureOf,
  retryErasure,
  type EraseResult,
  type PreviewRead,
} from "@/server/auth/data-requests";
import { logFailure } from "@/server/log";
import {
  openDataRequest,
  reopenRequest,
  startAccessRequest,
  type BeginOutcome,
  type DetailRead,
  type RetryOutcome,
} from "@/server/work/data-requests";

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

export async function previewErasureAction(
  screen: unknown,
  choice: unknown,
): Promise<PreviewRead | Stopped> {
  const asked = await who(screen);
  if (!asked.actor) return asked.stopped;
  const chosen = readChoice(choice);
  if (!chosen) return { status: "not-found" };
  try {
    return await previewErasureOf(asked.actor, chosen);
  } catch (error) {
    logFailure("data-request-preview-failed", error);
    return { status: "failed" };
  }
}

export async function startAccessAction(
  screen: unknown,
  choice: unknown,
): Promise<BeginOutcome | Stopped> {
  const asked = await who(screen);
  if (!asked.actor) return asked.stopped;
  const chosen = readChoice(choice);
  if (!chosen) return { status: "not-found" };
  try {
    return await startAccessRequest(asked.actor, chosen);
  } catch (error) {
    logFailure("data-request-start-failed", error);
    return { status: "failed" };
  }
}

export async function eraseAction(
  screen: unknown,
  choice: unknown,
  typedEmail: unknown,
): Promise<EraseResult | Stopped> {
  const asked = await who(screen);
  if (!asked.actor) return asked.stopped;
  const chosen = readChoice(choice);
  if (!chosen) return { status: "not-found" };
  try {
    return await eraseSubject(asked.actor, chosen, typedEmail);
  } catch (error) {
    logFailure("data-request-erase-failed", error);
    return { status: "failed" };
  }
}

export async function retryErasureAction(
  screen: unknown,
  requestId: unknown,
  typedEmail: unknown,
): Promise<EraseResult | Stopped> {
  const asked = await who(screen);
  if (!asked.actor) return asked.stopped;
  try {
    return await retryErasure(asked.actor, requestId, typedEmail);
  } catch (error) {
    logFailure("data-request-retry-failed", error);
    return { status: "failed" };
  }
}

export async function retryAccessAction(
  screen: unknown,
  requestId: unknown,
): Promise<{ status: RetryOutcome["status"] } | Stopped> {
  const asked = await who(screen);
  if (!asked.actor) return asked.stopped;
  try {
    // Only the answer goes back to the page, never the stored request.
    const { status } = await reopenRequest(asked.actor, requestId);
    return { status };
  } catch (error) {
    logFailure("data-request-retry-failed", error);
    return { status: "failed" };
  }
}

export async function readRequestAction(
  screen: unknown,
  requestId: unknown,
): Promise<DetailRead | Stopped> {
  const asked = await who(screen);
  if (!asked.actor) return asked.stopped;
  try {
    return await openDataRequest(asked.actor, requestId);
  } catch (error) {
    logFailure("data-request-read-failed", error);
    return { status: "failed" };
  }
}
