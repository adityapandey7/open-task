// What a client user may reach: their own company's Shared records, in their
// own workspace. Nothing else. Pure: no I/O, no Next.js imports.
import { ForbiddenError } from "../policy/permissions";
import type { ClientActor, WorkActor } from "../work/actor";

export interface ClientScope {
  workspaceId: string;
  clientId: string;
}

/**
 * The scope of a client user; null for everyone else, and for a client user
 * who (impossibly, the database forbids it) has no company.
 */
export function clientScope(
  actor: Pick<WorkActor, "workspaceId" | "role" | "clientId"> | null | undefined,
): ClientScope | null {
  if (!actor || actor.role !== "CLIENT") return null;
  const { workspaceId, clientId } = actor;
  if (typeof workspaceId !== "string" || !workspaceId) return null;
  if (typeof clientId !== "string" || !clientId) return null;
  return { workspaceId, clientId };
}

/** For a portal server function that cannot answer "not found": throws. */
export function requireClientActor(actor: WorkActor): ClientActor {
  if (!clientScope(actor)) throw new ForbiddenError("portal");
  return actor as ClientActor;
}
