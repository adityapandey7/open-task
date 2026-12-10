"use server";

// What the People page asks of the server. The actor is read here, never taken
// from the page, and the page sends an address or an invitation id and nothing
// else: the company is the actor's own. `screen` is the membership the page was
// rendered for, so that someone else signing in on the same browser is told to
// reload.
import { refresh } from "next/cache";
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import {
  cancelPortalInvitation,
  invitePortalColleague,
  resendPortalInvitation,
} from "@/server/portal/people";
import type { WorkActor } from "@/server/work/actor";

type Stopped = { status: "stale" } | { status: "failed" };

async function run<Result extends { status: string }>(
  screen: unknown,
  work: (actor: WorkActor) => Promise<Result>,
): Promise<Result | Stopped> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    const result = await work(actor);
    // A refusal or a mistake in the form changes nothing on the page.
    if (result.status !== "denied" && result.status !== "invalid") refresh();
    return result;
  } catch (error) {
    logFailure("portal-people-action-failed", error);
    return { status: "failed" };
  }
}

export async function inviteColleague(screen: unknown, email: unknown) {
  return run(screen, (actor) => invitePortalColleague(actor, { email }));
}

export async function resendInvitation(screen: unknown, invitationId: unknown) {
  return run(screen, (actor) => resendPortalInvitation(actor, invitationId));
}

export async function cancelInvitation(screen: unknown, invitationId: unknown) {
  return run(screen, (actor) => cancelPortalInvitation(actor, invitationId));
}
