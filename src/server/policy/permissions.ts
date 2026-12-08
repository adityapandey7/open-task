// The role table from docs/epics/E01-team-access/epic.md. Pure: no imports and
// no I/O. Anything unknown or unproven is denied.

export const ROLES = ["ADMIN", "MANAGER", "MEMBER", "CLIENT", "GUEST"] as const;
export type Role = (typeof ROLES)[number];

export const ACTIONS = [
  "client.view",
  "project.view",
  "task.view",
  "task.create",
  "task.assign",
  "task.editStatus",
  "task.editDates",
  "approval.decide",
  "comment.viewInternal",
  "users.manage",
  "settings.manage",
  "clientUser.invite",
] as const;
export type Action = (typeof ACTIONS)[number];

/** What the caller has established about the record being acted on. */
export interface Facts {
  /** It belongs to a client assigned to the actor. */
  inAssignedClient?: boolean;
  /**
   * The actor owns the task (watching does not count). For a client or project:
   * the actor owns a task in it. For task.create: the new task will be theirs.
   */
  isTaskOwner?: boolean;
  /** It belongs to the actor's own client company. */
  ownCompany?: boolean;
  /** It has been shared with the client. */
  sharedWithClient?: boolean;
}

const REQUIRED_FACTS = {
  all: [],
  assignedClients: ["inAssignedClient"],
  own: ["isTaskOwner"],
  ownCompany: ["ownCompany"],
  ownCompanyShared: ["ownCompany", "sharedWithClient"],
} as const satisfies Record<string, readonly (keyof Facts)[]>;

export type Scope = keyof typeof REQUIRED_FACTS | "none";

// An action missing from a role's entry is denied.
const MATRIX: Record<Role, Partial<Record<Action, Scope>>> = {
  ADMIN: {
    "client.view": "all",
    "project.view": "all",
    "task.view": "all",
    "task.create": "all",
    "task.assign": "all",
    "task.editStatus": "all",
    "task.editDates": "all",
    "approval.decide": "all",
    "comment.viewInternal": "all",
    "users.manage": "all",
    "settings.manage": "all",
    "clientUser.invite": "all",
  },
  MANAGER: {
    "client.view": "assignedClients",
    "project.view": "assignedClients",
    "task.view": "assignedClients",
    "task.create": "assignedClients",
    "task.assign": "assignedClients",
    "task.editStatus": "assignedClients",
    "task.editDates": "assignedClients",
    "approval.decide": "assignedClients",
    "comment.viewInternal": "assignedClients",
    "clientUser.invite": "assignedClients",
  },
  MEMBER: {
    "client.view": "own",
    "project.view": "own",
    "task.view": "own",
    "task.create": "own",
    "task.assign": "own",
    "task.editStatus": "own",
    "task.editDates": "own",
    "comment.viewInternal": "own",
  },
  CLIENT: {
    "client.view": "ownCompanyShared",
    "project.view": "ownCompanyShared",
    "task.view": "ownCompanyShared",
    "approval.decide": "ownCompanyShared",
    "clientUser.invite": "ownCompany",
  },
  GUEST: {
    "task.view": "own",
    "task.editStatus": "own",
    "task.editDates": "own",
  },
};

export class ForbiddenError extends Error {
  constructor(readonly action: string) {
    super(`Not allowed: ${action}`);
    this.name = "ForbiddenError";
  }
}

// hasOwn, so that names such as "toString" or "__proto__" never match.
function own<T extends object>(object: T, key: unknown): key is keyof T {
  return typeof key === "string" && Object.hasOwn(object, key);
}

export function scopeFor(role: Role, action: Action): Scope {
  if (!own(MATRIX, role)) return "none";
  const rules = MATRIX[role];
  return own(rules, action) ? (rules[action] ?? "none") : "none";
}

export function can(
  actor: { role: Role },
  action: Action,
  facts: Facts = {},
): boolean {
  const scope = scopeFor(actor?.role, action);
  if (scope === "none") return false;
  return REQUIRED_FACTS[scope].every(
    (fact) => own(facts ?? {}, fact) && facts[fact] === true,
  );
}

export function assertCan(
  actor: { role: Role },
  action: Action,
  facts?: Facts,
): void {
  if (!can(actor, action, facts)) throw new ForbiddenError(action);
}
