"use server";

// Next checks the Origin of every server function call (CSRF protection). Each
// action reads the actor itself, and the functions it calls check what they may
// do. `screen` is the membership the page was rendered for: if the browser has
// since signed in as someone else, nothing is done in their name.
import { refresh } from "next/cache";
import { requireActor, type Actor } from "@/server/auth/session";
import * as team from "@/server/auth/team";
import { logFailure } from "@/server/log";

type Stopped = { status: "stale" } | { status: "failed" };

async function run<Result extends { status: string }>(
  screen: unknown,
  work: (actor: Actor) => Promise<Result>,
  /** Whether to send the page again with the answer. */
  changed: (result: Result, actor: Actor) => boolean = () => true,
): Promise<Result | Stopped> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    const result = await work(actor);
    if (result.status !== "forbidden" && changed(result, actor)) refresh();
    return result;
  } catch (error) {
    logFailure("people-action-failed", error);
    return { status: "failed" };
  }
}

export async function invite(screen: unknown, email: unknown, role: unknown) {
  return run(
    screen,
    (actor) => team.inviteMember(actor, { email, role }),
    (result) => result.status !== "invalid",
  );
}

export async function resend(screen: unknown, invitationId: unknown) {
  return run(screen, (actor) => team.resendInvitation(actor, invitationId));
}

export async function cancel(screen: unknown, invitationId: unknown) {
  return run(screen, (actor) => team.cancelInvitation(actor, invitationId));
}

// Someone who has just given up their own access is sent elsewhere by the
// browser; re-sending this page would only refuse them first.
const unlessSelf =
  (membershipId: unknown) =>
  (result: team.MembershipOutcome, actor: Actor) =>
    !(result.status === "ok" && membershipId === actor.membershipId);

export async function setRole(
  screen: unknown,
  membershipId: unknown,
  role: unknown,
) {
  return run(
    screen,
    (actor) => team.changeRole(actor, membershipId, role),
    (result, actor) =>
      unlessSelf(membershipId)(result, actor) ||
      (result.status === "ok" && result.role === "ADMIN"),
  );
}

export async function deactivate(screen: unknown, membershipId: unknown) {
  return run(
    screen,
    (actor) => team.deactivateMember(actor, membershipId),
    unlessSelf(membershipId),
  );
}

export async function reactivate(screen: unknown, membershipId: unknown) {
  return run(screen, (actor) => team.reactivateMember(actor, membershipId));
}
