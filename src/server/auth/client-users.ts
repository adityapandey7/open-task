// Client users: people at a client company who sign in to the portal (S30).
// What an Admin or an assigned Manager does on the client's page. Every function
// checks the actor itself, and takes only ids of this workspace's clients,
// memberships and invitations: never a user id. No Next.js imports.
import { normalizeEmail } from "../../lib/email-address";
import { inviteEmailError, INVITE_LIFETIME_DAYS } from "../../lib/invite";
import {
  forWorkspace,
  InvitationExistsError,
  NotFoundError,
  type ClientRecord,
} from "../data";
import {
  changeClientUser,
  identityDb,
  type Actor,
  type IdentityDb,
} from "../identity";
import { can } from "../policy/permissions";
import { inviteExpiry, newInviteToken, sendInvitation } from "./invites";
import { mayEmailInvitation } from "./limits";
import { deliver } from "./team";

type Denied = { status: "denied" };
const DENIED: Denied = { status: "denied" };

const DAY = 24 * 60 * 60 * 1000;

const assignedTo = (actor: Actor, client: ClientRecord) =>
  client.managers.some((manager) => manager.membershipId === actor.membershipId);

/** The client, if it is in the actor's workspace; null for any other id. */
async function findClient(
  actor: Actor,
  id: unknown,
  db: IdentityDb,
): Promise<ClientRecord | null> {
  try {
    return await forWorkspace(actor, db).clients.get(id as string);
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

/**
 * Admin everywhere, a Manager for assigned clients. A client user may invite
 * only into their own company, so for them the company is theirs, whatever was
 * asked for.
 */
const mayInvite = (actor: Actor, client: ClientRecord) =>
  can(actor, "clientUser.invite", {
    inAssignedClient: assignedTo(actor, client),
    ownCompany: actor.role === "CLIENT" && actor.clientId === client.id,
  });

/** Admin, or a Manager assigned to the client. Client users never manage. */
const mayManage = (actor: Actor, client: ClientRecord) =>
  can(actor, "clientUser.manage", { inAssignedClient: assignedTo(actor, client) });

export type ClientUserRow =
  | { kind: "active"; id: string; name: string; email: string; joinedAt: Date }
  | {
      kind: "invited";
      /** The invitation's id, not a membership's. */
      id: string;
      email: string;
      invitedAt: Date;
      expires: Date;
      expired: boolean;
      emailFailed: boolean;
    }
  | {
      kind: "deactivated";
      id: string;
      name: string;
      email: string;
      deactivatedAt: Date;
      /** Their personal data is gone, and they cannot come back. */
      erased: boolean;
    };

/**
 * Everyone at one client company: active, invited and deactivated, in that
 * order. Null for anyone who may not manage its client users, and for a client
 * that is not in the workspace.
 */
export async function listClientUsers(
  actor: Actor,
  clientId: unknown,
  client?: IdentityDb,
  now = new Date(),
): Promise<ClientUserRow[] | null> {
  const db = identityDb(client);
  const company = await findClient(actor, clientId, db);
  if (!company || !mayManage(actor, company)) return null;
  const data = forWorkspace(actor, db);
  const [users, invitations, erased] = await Promise.all([
    data.members.clientUsers(company.id),
    data.invitations.listPendingForClient(company.id),
    data.members.erasedIds(),
  ]);
  const active: ClientUserRow[] = [];
  const off: Extract<ClientUserRow, { kind: "deactivated" }>[] = [];
  for (const user of users) {
    const { id, email, createdAt, deactivatedAt } = user;
    const name = user.name ?? email;
    if (deactivatedAt === null) {
      active.push({ kind: "active", id, name, email, joinedAt: createdAt });
    } else {
      off.push({
        kind: "deactivated",
        id,
        name,
        email,
        deactivatedAt,
        erased: erased.has(id),
      });
    }
  }
  // Newest first.
  off.sort((a, b) => b.deactivatedAt.getTime() - a.deactivatedAt.getTime());
  const invited: ClientUserRow[] = invitations.map((invitation) => ({
    kind: "invited",
    id: invitation.id,
    email: invitation.email,
    // A new link always lasts the full time, so the day it was sent follows.
    invitedAt: new Date(invitation.expires.getTime() - INVITE_LIFETIME_DAYS * DAY),
    expires: invitation.expires,
    expired: invitation.expires.getTime() <= now.getTime(),
    emailFailed: invitation.emailFailed,
  }));
  return [...active, ...invited, ...off];
}

type Delivery = { status: "sent" | "not-sent"; email: string };

export type InviteClientOutcome =
  | Denied
  | { status: "invalid"; error: string }
  | Delivery;

const ALREADY_INVITED = {
  status: "invalid",
  error:
    "This address already has an invitation. Use Resend in the Client users list.",
} as const;

/**
 * Looks like any other success, so that nothing is learned about an address
 * that is used elsewhere. Only its mailbox owner is told, if there is an
 * account to be told about.
 */
async function quietly(
  actor: Actor,
  client: ClientRecord,
  email: string,
  mail: boolean,
  db: IdentityDb,
): Promise<Delivery> {
  // Counted, and refused, exactly like an invitation that is saved (S101).
  if (!(await mayEmailInvitation(actor.workspaceId, email, db))) {
    return { status: "not-sent", email };
  }
  if (mail) {
    const { name: businessName } = await forWorkspace(actor, db).workspace.get();
    await sendInvitation(
      {
        to: email,
        workspaceId: actor.workspaceId,
        businessName,
        inviter: { name: actor.name, email: actor.email },
        role: "CLIENT",
        clientName: client.name,
        // Never used: an address with an account gets no link.
        token: "",
      },
      db,
    );
  }
  return { status: "sent", email };
}

/**
 * Invites one person into one client company. Answers the same way whether or
 * not the address is used elsewhere; only the email differs. Throws if no
 * invitation could be saved.
 */
export async function inviteClientUser(
  actor: Actor,
  input: { email: unknown; clientId: unknown },
  client?: IdentityDb,
): Promise<InviteClientOutcome> {
  const db = identityDb(client);
  // A client user invites into their own company only, whatever was asked for.
  const asked = actor?.role === "CLIENT" ? actor.clientId : input.clientId;
  const company = await findClient(actor, asked, db);
  if (!company || !mayInvite(actor, company)) return DENIED;
  const { email: typed } = input;
  if (typeof typed !== "string") throw new TypeError("Not an invitation.");
  const error = inviteEmailError(typed);
  if (error) return { status: "invalid", error };
  const email = normalizeEmail(typed);
  const data = forWorkspace(actor, db);

  const alreadyHere = async (): Promise<InviteClientOutcome | null> => {
    const member = await data.members.findByEmail(email);
    if (!member) return null;
    if (member.clientId !== company.id) {
      // Staff, or a client of another company: not for the inviter to learn.
      return quietly(actor, company, email, true, db);
    }
    const name = member.name ?? member.email;
    return {
      status: "invalid",
      error: member.deactivatedAt
        ? `${name} is deactivated. Use Reactivate in the Client users list.`
        : `${name} is already a client user of ${company.name}.`,
    };
  };
  const here = await alreadyHere();
  if (here) return here;
  const existing = await data.invitations.findByEmail(email);
  if (existing && !existing.acceptedAt) {
    if (existing.clientId === company.id) return ALREADY_INVITED;
    // Someone else's invitation, which this inviter has no business knowing.
    return quietly(actor, company, email, false, db);
  }
  if (existing) {
    // It may have been accepted since they were looked for (S104).
    const joinedNow = await alreadyHere();
    if (joinedNow) return joinedNow;
    // Accepted, yet no longer a member: the old record is in the way.
    await data.invitations.delete(existing.id);
  }

  const { token, tokenHash } = newInviteToken();
  let invitation;
  try {
    invitation = await data.invitations.create({
      email,
      role: "CLIENT",
      clientId: company.id,
      invitedById: actor.membershipId,
      tokenHash,
      expires: inviteExpiry(),
    });
  } catch (failure) {
    if (failure instanceof InvitationExistsError) return ALREADY_INVITED;
    throw failure;
  }
  return deliver(actor, invitation, token, db);
}

type Joined = { status: "joined"; name: string };

/** Who took up an accepted invitation, by first name. */
async function joined(actor: Actor, id: string, db: IdentityDb): Promise<Joined> {
  const data = forWorkspace(actor, db);
  const { email } = await data.invitations.get(id);
  const member = await data.members.findByEmail(email);
  return { status: "joined", name: member?.name?.split(/\s+/)[0] ?? email };
}

/** The invitation, if it is one of this client's; null for any other id. */
async function findClientInvitation(
  actor: Actor,
  client: ClientRecord,
  id: unknown,
  db: IdentityDb,
) {
  try {
    const invitation = await forWorkspace(actor, db).invitations.get(id as string);
    return invitation.clientId === client.id ? invitation : null;
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

export type ResendClientOutcome = Denied | Delivery | Joined | { status: "gone" };

/** A new link for 7 days; the old one stops working. */
export async function resendClientInvitation(
  actor: Actor,
  clientId: unknown,
  invitationId: unknown,
  client?: IdentityDb,
): Promise<ResendClientOutcome> {
  const db = identityDb(client);
  const company = await findClient(actor, clientId, db);
  if (!company || !mayManage(actor, company)) return DENIED;
  const invitation = await findClientInvitation(actor, company, invitationId, db);
  if (!invitation) return { status: "gone" };
  const { token, tokenHash } = newInviteToken();
  const renewed = await forWorkspace(actor, db).invitations.renew(invitation.id, {
    invitedById: actor.membershipId,
    tokenHash,
    expires: inviteExpiry(),
  });
  if (!renewed) return joined(actor, invitation.id, db);
  return deliver(actor, renewed, token, db);
}

export type CancelClientOutcome = Denied | { status: "cancelled" } | Joined;

export async function cancelClientInvitation(
  actor: Actor,
  clientId: unknown,
  invitationId: unknown,
  client?: IdentityDb,
): Promise<CancelClientOutcome> {
  const db = identityDb(client);
  const company = await findClient(actor, clientId, db);
  if (!company || !mayManage(actor, company)) return DENIED;
  const invitation = await findClientInvitation(actor, company, invitationId, db);
  // Someone else cancelled it first, or it was never this client's.
  if (!invitation) return { status: "cancelled" };
  const outcome = await forWorkspace(actor, db).invitations.cancel(invitation.id);
  return outcome === "cancelled"
    ? { status: "cancelled" }
    : joined(actor, invitation.id, db);
}

export type ClientAccessOutcome =
  | Denied
  | { status: "ok"; name: string | null; email: string }
  | { status: "gone" };

async function change(
  actor: Actor,
  clientId: unknown,
  membershipId: unknown,
  what: "deactivate" | "reactivate",
  client?: IdentityDb,
): Promise<ClientAccessOutcome> {
  // The transaction checks who is asking again, as they are at that moment.
  if (!can(actor, "clientUser.manage", { inAssignedClient: true })) return DENIED;
  const outcome = await changeClientUser(
    actor,
    clientId as string,
    membershipId as string,
    what,
    identityDb(client),
  );
  return outcome.status === "not-found" ? { status: "gone" } : outcome;
}

/** Access stops at once, and every session of theirs ends. */
export const deactivateClientUser = (
  actor: Actor,
  clientId: unknown,
  membershipId: unknown,
  client?: IdentityDb,
) => change(actor, clientId, membershipId, "deactivate", client);

/** Access returns at once. No email is sent. */
export const reactivateClientUser = (
  actor: Actor,
  clientId: unknown,
  membershipId: unknown,
  client?: IdentityDb,
) => change(actor, clientId, membershipId, "reactivate", client);
