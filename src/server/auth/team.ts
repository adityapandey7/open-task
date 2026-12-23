// What an Admin does on the People page. Every function checks the actor itself,
// and takes only ids of this workspace's memberships and invitations: never a
// user id. No Next.js imports.
import { normalizeEmail } from "../../lib/email-address";
import { inviteEmailError, isInviteRole, isTeamRole } from "../../lib/invite";
import {
  forWorkspace,
  InvitationExistsError,
  NotFoundError,
  type Invitation,
  type Person,
} from "../data";
import {
  changeMembership,
  identityDb,
  listPendingEmails,
  type Actor,
  type IdentityDb,
  type MembershipChange,
  type MembershipOutcome,
  type PendingEmail,
} from "../identity";
import { can } from "../policy/permissions";
import { inviteExpiry, newInviteToken, sendInvitation } from "./invites";
import { mayEmailInvitation } from "./limits";

export type { MembershipOutcome };

type Forbidden = { status: "forbidden" };
const FORBIDDEN: Forbidden = { status: "forbidden" };
const mayManage = (actor: Actor) => can(actor, "users.manage");

export interface TeamList {
  invitations: Pick<
    Invitation,
    "id" | "email" | "role" | "createdAt" | "expires" | "emailFailed"
  >[];
  /**
   * `erased`: their personal data is gone, and they cannot come back. `pending`: a
   * new address that waits for them to confirm it (E11 S142).
   */
  people: (Person & { erased: boolean; pending: PendingEmail | null })[];
}

/** Null for anyone who may not manage people. Client users are left out (S30). */
export async function listTeam(
  actor: Actor,
  client?: IdentityDb,
): Promise<TeamList | null> {
  if (!mayManage(actor)) return null;
  const data = forWorkspace(actor, identityDb(client));
  const [invitations, people, erased, waiting] = await Promise.all([
    data.invitations.list(),
    data.members.people(),
    data.members.erasedIds(),
    listPendingEmails(actor.workspaceId, null, identityDb(client)),
  ]);
  const pending = new Map(waiting.map((row) => [row.membershipId, row]));
  return {
    invitations: invitations
      // Client invitations are listed under their company instead.
      .filter(
        (invitation) =>
          invitation.acceptedAt === null && invitation.role !== "CLIENT",
      )
      // Picked one by one: the token hash stays on the server.
      .map(({ id, email, role, createdAt, expires, emailFailed }) => ({
        id,
        email,
        role,
        createdAt,
        expires,
        emailFailed,
      })),
    people: people
      .filter((person) => person.role !== "CLIENT")
      .map((person) => ({
        ...person,
        erased: erased.has(person.id),
        pending: pending.get(person.id) ?? null,
      })),
  };
}

type Delivery = { status: "sent" | "not-sent"; email: string };

export type InviteOutcome =
  | Forbidden
  | { status: "invalid"; error: string }
  | Delivery;

const ALREADY_INVITED = {
  status: "invalid",
  error: "This address already has an invitation. Use Resend on the People page.",
} as const;

/** Sends the link of an invitation, and records it if the email did not go. */
export async function deliver(
  actor: Actor,
  invitation: Invitation,
  token: string,
  db: IdentityDb,
): Promise<Delivery> {
  const data = forWorkspace(actor, db);
  const { name: businessName } = await data.workspace.get();
  const company = invitation.clientId
    ? await data.clients.get(invitation.clientId)
    : null;
  const sent =
    (await mayEmailInvitation(actor.workspaceId, invitation.email, db)) &&
    (await sendInvitation(
      {
        to: invitation.email,
        workspaceId: actor.workspaceId,
        businessName,
        inviter: { name: actor.name, email: actor.email },
        role: invitation.role,
        clientName: company?.name,
        token,
      },
      db,
    ));
  if (!sent) await data.invitations.setEmailFailed(invitation.id, true);
  return { status: sent ? "sent" : "not-sent", email: invitation.email };
}

/**
 * Answers the same way whether or not the address has an account elsewhere; only
 * the email differs. Throws if no invitation could be saved.
 */
export async function inviteMember(
  actor: Actor,
  input: { email: unknown; role: unknown },
  client?: IdentityDb,
): Promise<InviteOutcome> {
  if (!mayManage(actor)) return FORBIDDEN;
  const { email: typed, role } = input;
  if (typeof typed !== "string" || !isInviteRole(role)) {
    throw new TypeError("Not an invitation.");
  }
  const error = inviteEmailError(typed);
  if (error) return { status: "invalid", error };
  const email = normalizeEmail(typed);
  const db = identityDb(client);
  const data = forWorkspace(actor, db);

  const alreadyHere = async (): Promise<InviteOutcome | null> => {
    const member = await data.members.findByEmail(email);
    if (!member) return null;
    const name = member.name ?? member.email;
    return {
      status: "invalid",
      error: member.deactivatedAt
        ? `${name} is deactivated. Use Reactivate on the People page.`
        : `${name} is already in this workspace.`,
    };
  };
  const here = await alreadyHere();
  if (here) return here;
  const existing = await data.invitations.findByEmail(email);
  if (existing && !existing.acceptedAt) return ALREADY_INVITED;
  if (existing) {
    // It may have been accepted since they were looked for (S104).
    const joinedNow = await alreadyHere();
    if (joinedNow) return joinedNow;
    // Accepted, yet no longer a member: the old record is in the way.
    await data.invitations.delete(existing.id);
  }

  const { token, tokenHash } = newInviteToken();
  let invitation: Invitation;
  try {
    invitation = await data.invitations.create({
      email,
      role,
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
async function joined(actor: Actor, id: string, db: IdentityDb) {
  const data = forWorkspace(actor, db);
  const { email } = await data.invitations.get(id);
  const member = await data.members.findByEmail(email);
  const name = member?.name?.split(/\s+/)[0] ?? email;
  return { status: "joined", name } as const;
}

export type ResendOutcome = Forbidden | Delivery | Joined | { status: "gone" };

/** A new link for 7 days; the old one stops working. */
export async function resendInvitation(
  actor: Actor,
  id: unknown,
  client?: IdentityDb,
): Promise<ResendOutcome> {
  if (!mayManage(actor)) return FORBIDDEN;
  const db = identityDb(client);
  const { invitations } = forWorkspace(actor, db);
  const { token, tokenHash } = newInviteToken();
  try {
    // A client invitation is managed on its company's page, not here.
    if ((await invitations.get(id as string)).role === "CLIENT") {
      return { status: "gone" };
    }
    const renewed = await invitations.renew(id as string, {
      invitedById: actor.membershipId,
      tokenHash,
      expires: inviteExpiry(),
    });
    if (!renewed) return await joined(actor, id as string, db);
    return await deliver(actor, renewed, token, db);
  } catch (error) {
    if (error instanceof NotFoundError) return { status: "gone" };
    throw error;
  }
}

export type CancelOutcome = Forbidden | { status: "cancelled" } | Joined;

export async function cancelInvitation(
  actor: Actor,
  id: unknown,
  client?: IdentityDb,
): Promise<CancelOutcome> {
  if (!mayManage(actor)) return FORBIDDEN;
  const db = identityDb(client);
  try {
    const { invitations } = forWorkspace(actor, db);
    if ((await invitations.get(id as string)).role === "CLIENT") {
      return { status: "cancelled" };
    }
    const outcome = await invitations.cancel(id as string);
    if (outcome === "cancelled") return { status: "cancelled" };
    return await joined(actor, id as string, db);
  } catch (error) {
    // Someone else cancelled it first, or it was never this workspace's.
    if (error instanceof NotFoundError) return { status: "cancelled" };
    throw error;
  }
}

async function change(
  actor: Actor,
  membershipId: unknown,
  what: MembershipChange,
  client?: IdentityDb,
): Promise<MembershipOutcome> {
  if (!mayManage(actor)) return FORBIDDEN;
  return changeMembership(
    actor,
    membershipId as string,
    what,
    identityDb(client),
  );
}

export async function changeRole(
  actor: Actor,
  membershipId: unknown,
  role: unknown,
  client?: IdentityDb,
): Promise<MembershipOutcome> {
  if (!mayManage(actor)) return FORBIDDEN;
  if (!isTeamRole(role)) throw new TypeError("Not a team role.");
  return change(actor, membershipId, { kind: "role", role }, client);
}

export const deactivateMember = (
  actor: Actor,
  membershipId: unknown,
  client?: IdentityDb,
) => change(actor, membershipId, { kind: "deactivate" }, client);

export const reactivateMember = (
  actor: Actor,
  membershipId: unknown,
  client?: IdentityDb,
) => change(actor, membershipId, { kind: "reactivate" }, client);
