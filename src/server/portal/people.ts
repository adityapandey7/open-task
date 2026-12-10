// The people of the viewer's own company, and the invitations the viewer sent
// to colleagues (S32). The company always comes from the actor's membership as
// it is now, never from the request: a request that names a company or a role
// is refused. Every function here must be listed in ./registry.ts with a
// cross-client probe. No Next.js imports.
import { normalizeEmail } from "../../lib/email-address";
import { inviteEmailError } from "../../lib/invite";
import {
  ALREADY_INVITED,
  NAMELESS,
  orderColleagues,
  type Colleague,
} from "../../lib/portal-people";
import { deliverInvitation, findCurrentInviter } from "../auth/client-inviter";
import { inviteClientUser } from "../auth/client-users";
import { inviteExpiry, newInviteToken } from "../auth/invites";
import { forWorkspace, NotFoundError, type Invitation } from "../data";
import type { Db, WorkActor } from "../work/actor";

type Denied = { status: "denied" };
const DENIED: Denied = { status: "denied" };
type Gone = { status: "gone" };
const GONE: Gone = { status: "gone" };

/** The actor as they are now; null unless an active client user who may invite. */
const current = findCurrentInviter;

export interface PortalPeople {
  /** Active colleagues, the viewer first. Names only: no address of anyone. */
  people: Colleague[];
  /** Invitations the viewer sent that are still waiting, newest first. */
  invitations: {
    id: string;
    /** The address the viewer typed. */
    email: string;
    expires: Date;
    expired: boolean;
    emailFailed: boolean;
  }[];
}

/**
 * Who is at the viewer's company, and the viewer's own invitations. Null for
 * anyone who is not an active client user.
 */
export async function getPortalPeople(
  actor: WorkActor,
  db?: Db,
  now = new Date(),
): Promise<PortalPeople | null> {
  const who = await current(actor, db);
  if (!who) return null;
  const data = forWorkspace(actor, db);
  const [users, pending] = await Promise.all([
    data.members.clientUsers(who.clientId),
    data.invitations.listPendingForClient(who.clientId),
  ]);
  return {
    people: orderColleagues(
      users
        .filter((user) => user.deactivatedAt === null)
        .map((user) => ({
          name: user.name?.trim() || NAMELESS,
          you: user.id === actor.membershipId,
          joinedAt: user.createdAt,
        })),
    ),
    invitations: pending
      // Colleagues' and staff's invitations are not the viewer's to see.
      .filter(
        (invitation) =>
          invitation.invitedById === actor.membershipId &&
          invitation.role === "CLIENT",
      )
      .map(({ id, email, expires, emailFailed }) => ({
        id,
        email,
        expires,
        expired: expires.getTime() <= now.getTime(),
        emailFailed,
      })),
  };
}

type Delivery = { status: "sent" | "not-sent"; email: string };

export type PortalInviteOutcome =
  | Denied
  | { status: "invalid"; error: string }
  | Delivery;

/**
 * Invites one colleague into the viewer's own company, as a client user. The
 * input is the email and nothing else: any other field (a company, a role) is
 * refused, even one that names the viewer's own. An address that is already a
 * member, or is used or invited elsewhere, gets the same answer as a real
 * invitation, with nothing created, so that nothing is learned about it.
 */
export async function invitePortalColleague(
  actor: WorkActor,
  input: unknown,
  db?: Db,
): Promise<PortalInviteOutcome> {
  const who = await current(actor, db);
  if (!who) return DENIED;
  const fields = Object(input) as Record<string, unknown>;
  if (Object.keys(fields).some((key) => key !== "email")) return DENIED;
  const { email: typed } = fields;
  if (typeof typed !== "string") throw new TypeError("Not an invitation.");
  const error = inviteEmailError(typed);
  if (error) return { status: "invalid", error };
  const email = normalizeEmail(typed);

  // Their own pending invitation is in their list, so it may be named.
  const existing = await forWorkspace(actor, db).invitations.findByEmail(email);
  if (
    existing &&
    !existing.acceptedAt &&
    existing.clientId === who.clientId &&
    existing.invitedById === actor.membershipId
  ) {
    return { status: "invalid", error: ALREADY_INVITED };
  }

  const outcome = await inviteClientUser(
    who.inviter,
    { email, clientId: who.clientId },
    db,
  );
  // Whatever is already there (a member, someone else's invitation) is not for
  // a client user to learn: it looks like a success.
  if (outcome.status === "invalid") return { status: "sent", email };
  return outcome;
}

/** One of the viewer's own pending invitations; null for any other id. */
async function ownInvitation(
  actor: WorkActor,
  clientId: string,
  id: unknown,
  db?: Db,
): Promise<Invitation | null> {
  if (typeof id !== "string" || id === "") return null;
  let invitation: Invitation;
  try {
    invitation = await forWorkspace(actor, db).invitations.get(id);
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
  return invitation.clientId === clientId &&
    invitation.invitedById === actor.membershipId &&
    invitation.role === "CLIENT" &&
    invitation.acceptedAt === null
    ? invitation
    : null;
}

export type PortalResendOutcome = Denied | Gone | Delivery;

/**
 * A new link for 7 days, for an invitation the viewer sent; the old one stops
 * working. "gone" for anyone else's, one that was accepted, or none.
 */
export async function resendPortalInvitation(
  actor: WorkActor,
  invitationId: unknown,
  db?: Db,
): Promise<PortalResendOutcome> {
  const who = await current(actor, db);
  if (!who) return DENIED;
  const invitation = await ownInvitation(actor, who.clientId, invitationId, db);
  if (!invitation) return GONE;
  const { token, tokenHash } = newInviteToken();
  const renewed = await forWorkspace(actor, db).invitations.renew(invitation.id, {
    invitedById: actor.membershipId,
    tokenHash,
    expires: inviteExpiry(),
  });
  if (!renewed) return GONE;
  return deliverInvitation(who.inviter, renewed, token, db);
}

export type PortalCancelOutcome = Denied | Gone | { status: "cancelled" };

/** Cancels an invitation the viewer sent; the link stops working at once. */
export async function cancelPortalInvitation(
  actor: WorkActor,
  invitationId: unknown,
  db?: Db,
): Promise<PortalCancelOutcome> {
  const who = await current(actor, db);
  if (!who) return DENIED;
  const invitation = await ownInvitation(actor, who.clientId, invitationId, db);
  if (!invitation) return GONE;
  const outcome = await forWorkspace(actor, db).invitations.cancel(invitation.id);
  return outcome === "cancelled" ? { status: "cancelled" } : GONE;
}
