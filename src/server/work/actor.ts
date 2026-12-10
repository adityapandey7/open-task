import type { forWorkspace } from "../data";
import type { Role } from "../policy/permissions";

/** Who is acting, as read from the session for this request. */
export interface WorkActor {
  workspaceId: string;
  membershipId: string;
  role: Role;
  /** The client company of a client user; none (or null) for everyone else. */
  clientId?: string | null;
}

/** A client user with their company: the only kind the portal serves. */
export type ClientActor = WorkActor & { role: "CLIENT"; clientId: string };

/** Tests pass their own database client. */
export type Db = Parameters<typeof forWorkspace>[1];

/** What the policy needs to know about a client's records. */
export const assignment = (actor: WorkActor, managerIds: string[]) => ({
  inAssignedClient: managerIds.includes(actor.membershipId),
});
