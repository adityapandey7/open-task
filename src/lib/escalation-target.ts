// Who is told when something about a client needs a person's attention: the
// client's assigned active Managers, else the active Admins (S46, E07). Pure.

export interface TargetPerson {
  id: string;
  role: string;
  deactivatedAt: Date | null;
  name: string | null;
  email: string;
}

export interface Target {
  id: string;
  name: string | null;
  email: string;
}

export interface EscalationTargets {
  /** No Manager is assigned (or none is active), so the Admins are told. */
  toAdmin: boolean;
  targets: Target[];
}

/**
 * `managers` are the client's assigned people (null or empty for a task with no
 * client) and `everyone` is the workspace's people. A deactivated person is
 * never chosen; Managers win if any is active, otherwise the Admins.
 */
export function escalationTargets(
  managers: {
    membershipId: string;
    role: string;
    deactivatedAt: Date | null;
    name: string | null;
    email: string;
  }[],
  everyone: TargetPerson[],
): EscalationTargets {
  const active = managers
    .filter((manager) => manager.role === "MANAGER" && manager.deactivatedAt === null)
    .map((manager) => ({
      id: manager.membershipId,
      name: manager.name,
      email: manager.email,
    }));
  if (active.length > 0) return { toAdmin: false, targets: active };
  return {
    toAdmin: true,
    targets: everyone
      .filter((person) => person.role === "ADMIN" && person.deactivatedAt === null)
      .map((person) => ({ id: person.id, name: person.name, email: person.email })),
  };
}

/**
 * Who hears of a task that is still overdue (the second stage of the overdue
 * escalation, E07 S62): the targets above, without the owner, who has had the
 * first alert. If the owner was the client's only active Manager, the Admins
 * hear of it instead, so that a second person always does (and none of them
 * is the owner). May be empty: then nobody is told.
 */
export function stageTwoTargets(
  managers: Parameters<typeof escalationTargets>[0],
  everyone: TargetPerson[],
  ownerId: string,
): EscalationTargets {
  const first = escalationTargets(managers, everyone);
  const others = first.targets.filter((target) => target.id !== ownerId);
  if (others.length > 0) return { toAdmin: first.toAdmin, targets: others };
  if (first.toAdmin) return { toAdmin: true, targets: [] };
  const admins = escalationTargets([], everyone);
  return {
    toAdmin: true,
    targets: admins.targets.filter((target) => target.id !== ownerId),
  };
}
