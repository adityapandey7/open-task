// Who may do what with a recurring rule (E08 S65, S66), and a rule's number. Kept
// apart from the engine so that tasks.ts can use it without a cycle. No Next.js
// imports.
import type { RuleRecord, ScopedData } from "../data";
import { can, scopeFor } from "../policy/permissions";
import type { WorkActor } from "./actor";

/** Whether the actor may set up, edit or stop rules of this client. */
export async function mayManage(
  actor: WorkActor,
  clientId: string,
  tx: Pick<ScopedData, "clients">,
): Promise<boolean> {
  const scope = scopeFor(actor.role, "recurrence.manage");
  if (scope === "none") return false;
  const inAssignedClient =
    scope === "assignedClients" &&
    (await tx.clients.holdManager(clientId, actor.membershipId));
  return can(actor, "recurrence.manage", { inAssignedClient });
}

/**
 * The same, for a read (a screen deciding what to offer): it locks nothing, so
 * a write still checks again with `mayManage` inside its transaction.
 */
export async function maySetUp(
  actor: WorkActor,
  clientId: string,
  data: Pick<ScopedData, "clients">,
): Promise<boolean> {
  const scope = scopeFor(actor.role, "recurrence.manage");
  if (scope === "none") return false;
  const inAssignedClient =
    scope === "assignedClients" &&
    (await data.clients.listManagedBy(actor.membershipId)).some(
      (client) => client.id === clientId,
    );
  return can(actor, "recurrence.manage", { inAssignedClient });
}

/**
 * Whether staff of this role and client may see the rule. Admins all; Managers
 * their clients; Members and Guests the clients they own a task for. A client
 * user never.
 */
export async function maySee(
  actor: WorkActor,
  clientId: string,
  data: Pick<ScopedData, "clients" | "tasks">,
): Promise<boolean> {
  if (actor.role === "CLIENT") return false;
  if (actor.role === "ADMIN") return true;
  if (actor.role === "MANAGER") {
    const managed = await data.clients.listManagedBy(actor.membershipId);
    return managed.some((client) => client.id === clientId);
  }
  return data.tasks.isOwner(actor.membershipId, { clientId });
}

/**
 * The display number of every rule ("R-7"): its place among the workspace's
 * rules, oldest first. Derived, not stored: rules are never deleted, so a
 * number never moves.
 */
export async function ruleNumbers(
  data: Pick<ScopedData, "recurrence">,
): Promise<Map<string, number>> {
  const rules: Pick<RuleRecord, "id">[] = await data.recurrence.list();
  // `list` is newest first.
  return new Map(rules.map((rule, index) => [rule.id, rules.length - index]));
}
