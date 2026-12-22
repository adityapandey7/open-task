"use server";

// As for People: each action reads the actor itself, the functions it calls
// check what they may do, and `screen` is the membership the page was rendered
// for. Everything else a browser sends is checked there too.
import { refresh } from "next/cache";
import { requireActor, type Actor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import * as clients from "@/server/work/clients";
import * as projects from "@/server/work/projects";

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
    logFailure("client-action-failed", error);
    return { status: "failed" };
  }
}

export async function createClient(
  screen: unknown,
  name: unknown,
  managerIds: unknown,
) {
  return run(screen, (actor) =>
    clients.createClient(actor, { name, managerIds }),
  );
}

export async function updateClient(
  screen: unknown,
  clientId: unknown,
  name: unknown,
  managerIds: unknown,
  /** The name and Managers the dialog started from. */
  opened: unknown,
) {
  return run(screen, (actor) =>
    clients.updateClient(actor, clientId, { name, managerIds, opened }),
  );
}

export async function addProject(
  screen: unknown,
  clientId: unknown,
  name: unknown,
) {
  return run(screen, (actor) => projects.addProject(actor, clientId, name));
}
