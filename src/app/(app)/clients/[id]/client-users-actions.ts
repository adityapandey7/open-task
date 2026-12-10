"use server";

// As for People: each action reads the actor itself, the functions it calls
// check what they may do, and `screen` is the membership the page was rendered
// for. Everything else a browser sends is checked there too.
import { refresh } from "next/cache";
import * as clientUsers from "@/server/auth/client-users";
import { requireActor, type Actor } from "@/server/auth/session";
import { logFailure } from "@/server/log";

type Stopped = { status: "stale" } | { status: "failed" };

async function run<Result extends { status: string }>(
  screen: unknown,
  work: (actor: Actor) => Promise<Result>,
): Promise<Result | Stopped> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    const result = await work(actor);
    // A refusal or a mistake in the form changes nothing on the page.
    if (result.status !== "denied" && result.status !== "invalid") refresh();
    return result;
  } catch (error) {
    logFailure("client-user-action-failed", error);
    return { status: "failed" };
  }
}

export async function inviteClientUser(
  screen: unknown,
  clientId: unknown,
  email: unknown,
) {
  return run(screen, (actor) =>
    clientUsers.inviteClientUser(actor, { clientId, email }),
  );
}

export async function resendClientInvitation(
  screen: unknown,
  clientId: unknown,
  invitationId: unknown,
) {
  return run(screen, (actor) =>
    clientUsers.resendClientInvitation(actor, clientId, invitationId),
  );
}

export async function cancelClientInvitation(
  screen: unknown,
  clientId: unknown,
  invitationId: unknown,
) {
  return run(screen, (actor) =>
    clientUsers.cancelClientInvitation(actor, clientId, invitationId),
  );
}

export async function deactivateClientUser(
  screen: unknown,
  clientId: unknown,
  membershipId: unknown,
) {
  return run(screen, (actor) =>
    clientUsers.deactivateClientUser(actor, clientId, membershipId),
  );
}

export async function reactivateClientUser(
  screen: unknown,
  clientId: unknown,
  membershipId: unknown,
) {
  return run(screen, (actor) =>
    clientUsers.reactivateClientUser(actor, clientId, membershipId),
  );
}
