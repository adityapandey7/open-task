// "The client's Manager, else the Admin" for a task (shared by the approval
// reminder's alert and E07's escalation). The rule itself is in
// src/lib/escalation-target.ts; this reads what it needs.
import {
  escalationTargets,
  stageTwoTargets,
  type EscalationTargets,
} from "../../lib/escalation-target";
import type { ScopedData } from "../data";

/** A task with no client has no Manager, so its targets are the Admins. */
export async function resolveEscalationTargets(
  data: Pick<ScopedData, "clients" | "members">,
  clientId: string | null,
): Promise<EscalationTargets> {
  const managers = clientId ? (await data.clients.get(clientId)).managers : [];
  return escalationTargets(managers, await data.members.people());
}

/** The second overdue stage's targets: as above, without the task's owner. */
export async function resolveStageTwoTargets(
  data: Pick<ScopedData, "clients" | "members">,
  clientId: string | null,
  ownerId: string,
): Promise<EscalationTargets> {
  const managers = clientId ? (await data.clients.get(clientId)).managers : [];
  return stageTwoTargets(managers, await data.members.people(), ownerId);
}
