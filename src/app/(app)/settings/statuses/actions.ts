"use server";

// As for clients: each action reads the actor itself, the work functions check
// settings.manage and everything the browser sends, and `screen` is the
// membership the page was rendered for.
import { refresh } from "next/cache";
import { requireActor, type Actor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import * as settings from "@/server/work/status-settings";

type Stopped = { status: "stale" } | { status: "failed" };

async function run<Result extends { status: string }>(
  screen: unknown,
  work: (actor: Actor) => Promise<Result>,
): Promise<Result | Stopped> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    const result = await work(actor);
    // A refusal stays on screen to be read; the browser then loads afresh.
    if (result.status !== "denied") refresh();
    return result;
  } catch (error) {
    logFailure("status-action-failed", error);
    return { status: "failed" };
  }
}

export async function addStatus(
  screen: unknown,
  revision: unknown,
  name: unknown,
  category: unknown,
) {
  return run(screen, (actor) =>
    settings.addStatus(actor, revision, { name, category }),
  );
}

export async function renameStatus(
  screen: unknown,
  revision: unknown,
  id: unknown,
  name: unknown,
) {
  return run(screen, (actor) =>
    settings.renameStatus(actor, revision, id, name),
  );
}

export async function moveStatus(
  screen: unknown,
  revision: unknown,
  id: unknown,
  direction: unknown,
) {
  return run(screen, (actor) =>
    settings.moveStatus(actor, revision, id, direction),
  );
}

export async function savePostApprovalStatus(
  screen: unknown,
  revision: unknown,
  id: unknown,
) {
  return run(screen, (actor) =>
    settings.setPostApprovalStatus(actor, revision, id),
  );
}

export async function removeStatus(
  screen: unknown,
  revision: unknown,
  id: unknown,
  replacementId: unknown,
) {
  return run(screen, (actor) =>
    settings.removeStatus(actor, revision, id, replacementId),
  );
}
