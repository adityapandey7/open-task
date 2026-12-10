// A client user who invites colleagues (S32): who they are right now, and
// sending their invitations. The portal's People functions go through here, so
// that nothing outside src/server/{auth,identity} touches the identity lookups.
// No Next.js imports.
import { forWorkspace, NotFoundError, type Invitation } from "../data";
import { findActiveActor, identityDb, type Actor } from "../identity";
import { can } from "../policy/permissions";
import type { Db, WorkActor } from "../work/actor";
import { deliver } from "./team";

export interface CurrentInviter {
  /** As the database has them now, with name and address for the email. */
  inviter: Actor;
  /** Their company: the only one they may invite into. */
  clientId: string;
}

/**
 * The actor as they are now, from the database: still an active client user of
 * the company the request claims, and still allowed to invite. Null for anyone
 * else, whoever the caller says they are.
 */
export async function findCurrentInviter(
  actor: WorkActor,
  db?: Db,
): Promise<CurrentInviter | null> {
  if (
    !actor ||
    actor.role !== "CLIENT" ||
    typeof actor.workspaceId !== "string" ||
    typeof actor.clientId !== "string" ||
    typeof actor.membershipId !== "string"
  ) {
    return null;
  }
  let userId: string;
  try {
    ({ userId } = await forWorkspace(actor, db).members.get(actor.membershipId));
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
  const inviter = await findActiveActor({ userId }, identityDb(db));
  if (
    !inviter ||
    inviter.membershipId !== actor.membershipId ||
    inviter.workspaceId !== actor.workspaceId ||
    inviter.role !== "CLIENT" ||
    inviter.clientId !== actor.clientId ||
    !can(inviter, "clientUser.invite", { ownCompany: true })
  ) {
    return null;
  }
  return { inviter, clientId: actor.clientId };
}

/** Emails the link of an invitation, and records it if the email did not go. */
export const deliverInvitation = (
  inviter: Actor,
  invitation: Invitation,
  token: string,
  db?: Db,
) => deliver(inviter, invitation, token, identityDb(db));
