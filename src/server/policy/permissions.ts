// The role table from docs/epics/E01-team-access/epic.md, plus the manage and
// edit-details, watcher, comment, history and deliverable actions of
// docs/DELEGATED-DECISIONS.md (E02). Pure: no imports and no I/O.
// Anything unknown or unproven is denied.

export const ROLES = ["ADMIN", "MANAGER", "MEMBER", "CLIENT", "GUEST"] as const;
export type Role = (typeof ROLES)[number];

export const ACTIONS = [
  "client.view",
  "client.manage",
  "project.view",
  "project.manage",
  "task.view",
  "task.create",
  "task.assign",
  /** Title, description, priority and visibility; also needed to reassign. */
  "task.editDetails",
  "task.editStatus",
  "task.editDates",
  /** Adding, editing, ticking and removing checklist items (E08 S63); same scope as task.editDates. */
  "checklist.edit",
  /** Adding subtasks to a task (E08 S64): whoever can edit the parent; same scope as task.editDates. */
  "subtask.edit",
  /** Setting up, editing and stopping a recurring rule (E08 S65): Admin, or the client's Manager. */
  "recurrence.manage",
  /** Defining, editing, ordering and archiving custom fields (E08 S68): Admin only. */
  "customfield.manage",
  /** Filling, changing and clearing a task's custom field values (E08 S69): whoever can edit the task; same scope as task.editDates. */
  "customvalue.edit",
  /** Adding and removing watchers and tags. */
  "task.editWatchersTags",
  "task.viewHistory",
  /** Attaching, replacing and removing the deliverable. */
  "task.editDeliverable",
  "comment.post",
  "approval.decide",
  /** Sending a task to the client for approval, and withdrawing the request (S35). */
  "approval.send",
  "comment.viewInternal",
  "users.manage",
  "settings.manage",
  /** Applying an industry template to the workspace (E09 S70): Admin only. */
  "template.apply",
  /**
   * Importing tasks from a file (E09 S74 to S76): Admin, and a Manager, whose
   * rows are limited to assigned clients (S75, S76). Opening the import is
   * decided by the role alone (scopeFor), as for the dashboard; each row by
   * `can` with inAssignedClient.
   */
  "import.manage",
  /**
   * Exporting a view of the task list to CSV or Excel (E09 S78, PDF in S79): Admin,
   * and a Manager, whose file holds only tasks of assigned clients (the list's own
   * scope). Decided by the role alone (scopeFor).
   */
  "export.manage",
  /** Forwarding addresses and allowed senders for email capture (E10 S80): Admin only. */
  "capture.manage",
  /** Exporting everything in the workspace, and downloading it (E11 S91): Admin only. */
  "workspaceExport.manage",
  /** Making an access copy of one person's data and downloading it (E11 S93): Admin only. */
  "dataRequest.access",
  /** Erasing one person's personal data (E11 S93): Admin only. */
  "dataRequest.erase",
  /** Asking for the deletion of the whole workspace, and cancelling it (E11 S146): Admin only. */
  "workspace.delete",
  "clientUser.invite",
  /** Deactivating and reactivating client users, and resending or cancelling their invitations. */
  "clientUser.manage",
  /** Opening the workspace dashboard (E06): its counts and its task list. */
  "dashboard.view",
] as const;
export type Action = (typeof ACTIONS)[number];

/** What the caller has established about the record being acted on. */
export interface Facts {
  /** It belongs to a client assigned to the actor. */
  inAssignedClient?: boolean;
  /**
   * The actor owns the task (watching does not count: see isWatcher). For a client or project:
   * the actor owns a task in it. For task.create: the new task will be theirs.
   */
  isTaskOwner?: boolean;
  /** The actor watches the task. It lets them read, never change it. */
  isWatcher?: boolean;
  /** It belongs to the actor's own client company. */
  ownCompany?: boolean;
  /** It has been shared with the client. */
  sharedWithClient?: boolean;
}

const REQUIRED_FACTS = {
  all: [],
  assignedClients: ["inAssignedClient"],
  own: ["isTaskOwner"],
  /** Either one is enough. */
  ownOrWatched: ["isTaskOwner", "isWatcher"],
  ownCompany: ["ownCompany"],
  ownCompanyShared: ["ownCompany", "sharedWithClient"],
} as const satisfies Record<string, readonly (keyof Facts)[]>;

export type Scope = keyof typeof REQUIRED_FACTS | "none";

// An action missing from a role's entry is denied.
const MATRIX: Record<Role, Partial<Record<Action, Scope>>> = {
  ADMIN: {
    "client.view": "all",
    "client.manage": "all",
    "project.view": "all",
    "project.manage": "all",
    "task.view": "all",
    "task.create": "all",
    "task.assign": "all",
    "task.editDetails": "all",
    "task.editStatus": "all",
    "task.editDates": "all",
    "checklist.edit": "all",
    "subtask.edit": "all",
    "recurrence.manage": "all",
    "customfield.manage": "all",
    "customvalue.edit": "all",
    "task.editWatchersTags": "all",
    "task.viewHistory": "all",
    "task.editDeliverable": "all",
    "comment.post": "all",
    "approval.decide": "all",
    "approval.send": "all",
    "comment.viewInternal": "all",
    "users.manage": "all",
    "settings.manage": "all",
    "template.apply": "all",
    "import.manage": "all",
    "export.manage": "all",
    "capture.manage": "all",
    "workspaceExport.manage": "all",
    "dataRequest.access": "all",
    "dataRequest.erase": "all",
    "workspace.delete": "all",
    "clientUser.invite": "all",
    "clientUser.manage": "all",
    "dashboard.view": "all",
  },
  MANAGER: {
    "client.view": "assignedClients",
    "project.view": "assignedClients",
    "project.manage": "assignedClients",
    "task.view": "assignedClients",
    "task.create": "assignedClients",
    "task.assign": "assignedClients",
    "task.editDetails": "assignedClients",
    "task.editStatus": "assignedClients",
    "task.editDates": "assignedClients",
    "checklist.edit": "assignedClients",
    "subtask.edit": "assignedClients",
    "recurrence.manage": "assignedClients",
    "customvalue.edit": "assignedClients",
    "task.editWatchersTags": "assignedClients",
    "task.viewHistory": "assignedClients",
    "task.editDeliverable": "assignedClients",
    "comment.post": "assignedClients",
    "approval.decide": "assignedClients",
    "approval.send": "assignedClients",
    "comment.viewInternal": "assignedClients",
    "import.manage": "assignedClients",
    "export.manage": "assignedClients",
    "clientUser.invite": "assignedClients",
    "clientUser.manage": "assignedClients",
    "dashboard.view": "assignedClients",
  },
  MEMBER: {
    "client.view": "own",
    "project.view": "own",
    "task.view": "ownOrWatched",
    "task.viewHistory": "ownOrWatched",
    "comment.post": "ownOrWatched",
    "task.create": "own",
    "task.assign": "own",
    "task.editStatus": "own",
    "task.editDates": "own",
    "checklist.edit": "own",
    "subtask.edit": "own",
    "customvalue.edit": "own",
    "task.editDeliverable": "own",
    "comment.viewInternal": "ownOrWatched",
  },
  CLIENT: {
    "client.view": "ownCompanyShared",
    "project.view": "ownCompanyShared",
    "task.view": "ownCompanyShared",
    // Forced to Shared by the portal's own function (S33).
    "comment.post": "ownCompanyShared",
    "approval.decide": "ownCompanyShared",
    "clientUser.invite": "ownCompany",
  },
  GUEST: {
    "task.view": "ownOrWatched",
    "task.editStatus": "own",
    "task.editDates": "own",
    "checklist.edit": "own",
    "customvalue.edit": "own",
    "task.editDeliverable": "own",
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
  const holds = (fact: keyof Facts) =>
    own(facts ?? {}, fact) && facts[fact] === true;
  return scope === "ownOrWatched"
    ? REQUIRED_FACTS[scope].some(holds)
    : REQUIRED_FACTS[scope].every(holds);
}

export function assertCan(
  actor: { role: Role },
  action: Action,
  facts?: Facts,
): void {
  if (!can(actor, action, facts)) throw new ForbiddenError(action);
}
