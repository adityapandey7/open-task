// Who may see a task, as the role table says, for the notification pipeline
// (E07 S124) and for the delivery of an instant message (S60), which asks again
// at the moment of sending. No Next.js imports.
import type { Person, ScopedData, Visibility } from "../data";
import { can, type Facts, type Role } from "../policy/permissions";

export type VisibilityData = Pick<
  ScopedData,
  "notifications" | "members" | "watchers" | "clients"
>;

export interface TaskViewers {
  ownerId: string;
  clientId: string | null;
  /** Everyone with a membership here, deactivated ones too. */
  people: Person[];
  person(id: string): Person | undefined;
  /**
   * The role table says this person may view the task and, for a comment
   * marked Internal, may read it. False for someone who is not here.
   */
  canSee(id: string, commentVisibility?: Visibility): boolean;
}

/**
 * Reads what decides who may see the task, now (inside the caller's
 * transaction, after its own writes). Null for an id of no task here.
 */
export async function taskViewers(
  data: VisibilityData,
  taskId: string,
): Promise<TaskViewers | null> {
  const access = await data.notifications.taskAccess(taskId);
  if (!access) return null;
  // One after another: the caller's transaction has a single connection.
  const people = await data.members.people();
  const watcherIds = await data.watchers.ids(taskId);
  const managerIds = access.clientId
    ? (await data.clients.get(access.clientId)).managers.map(
        (manager) => manager.membershipId,
      )
    : [];
  const byId = new Map(people.map((person) => [person.id, person]));
  return {
    ownerId: access.ownerId,
    clientId: access.clientId,
    people,
    person: (id) => byId.get(id),
    canSee(id, commentVisibility) {
      const person = byId.get(id);
      if (!person) return false;
      const facts: Facts = {
        inAssignedClient: managerIds.includes(id),
        isTaskOwner: access.ownerId === id,
        isWatcher: watcherIds.includes(id),
      };
      const viewer = { role: person.role as Role };
      return (
        can(viewer, "task.view", facts) &&
        (commentVisibility !== "INTERNAL" ||
          can(viewer, "comment.viewInternal", facts))
      );
    },
  };
}
