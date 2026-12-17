// The only way features reach tenant data.
import {
  Prisma,
  type ChangeSource,
  type Invitation,
  type Membership,
  type NotificationChannel,
  type NotificationEvent,
  type NotificationPreferenceEvent,
  type Priority,
  type PrismaClient,
  type Role,
  type SavedViewSurface,
  type StatusCategory,
  type TaskApprovalState,
  type Visibility,
  type Workspace,
} from "../../generated/prisma/client";
import type { GroupCount } from "../../lib/task-groups";
import type { GroupBy } from "../../lib/task-query";
import { mayWhatsApp } from "../../lib/whatsapp-consent";
import { defaultDbClient } from "../db";
import {
  InvitationExistsError,
  MemberNotAddedError,
  MissingWorkspaceContextError,
  NameTakenError,
  NotFoundError,
} from "./errors";
import { withTenantGuard } from "./guard";

export {
  InvitationExistsError,
  MemberNotAddedError,
  MissingWorkspaceContextError,
  NameTakenError,
  NotFoundError,
  TenantGuardError,
} from "./errors";
export type {
  ChangeSource,
  Invitation,
  Membership,
  NotificationEvent,
  Priority,
  Role,
  SavedViewSurface,
  StatusCategory,
  TaskApprovalState,
  Visibility,
  Workspace,
};

/** A notification to store (E07 S124). */
export interface NewNotification {
  recipientId: string;
  event: NotificationEvent;
  taskId: string;
  /** Null for a scheduled event. */
  actorId: string | null;
  /** The source of the event; unique per recipient. */
  dedupeKey: string;
  /** Whether it shows in the inbox (the recipient's in-app choice); yes if unsaid. */
  inApp?: boolean;
}

/** One stored notification choice (E07 S59). */
export interface NotificationPreferenceRecord {
  membershipId: string;
  event: NotificationPreferenceEvent;
  channel: NotificationChannel;
  enabled: boolean;
}

/** A task as the overdue escalation (E07 S62) reads it. */
export interface EscalationTask {
  id: string;
  number: number;
  title: string;
  dueDate: Date | null;
  ownerId: string;
  clientId: string | null;
  clientName: string | null;
  statusName: string;
  category: StatusCategory;
}

/** What decides who may see a task, without any relation to read. */
export interface TaskAccess {
  ownerId: string;
  clientId: string | null;
}

/**
 * One notification as its recipient's inbox reads it (E07 S58): the row, who
 * caused it and the task it is about, as they are now. The caller decides, with
 * the role table, whether the recipient may still see the task before it shows
 * any of this.
 */
export interface NotificationLine {
  id: string;
  event: NotificationEvent;
  dedupeKey: string;
  createdAt: Date;
  readAt: Date | null;
  actor: {
    name: string | null;
    email: string;
    role: Role;
    /** A client user's company. */
    company: string | null;
  } | null;
  task: {
    id: string;
    number: number;
    title: string;
    ownerId: string;
    clientId: string | null;
    clientName: string | null;
    watcherIds: string[];
    /** The owner's name; null once they are deactivated (nobody is assigned). */
    ownerName: string | null;
  };
  /** MENTIONED: the comment as written, if it can be found. */
  comment: { body: string; visibility: Visibility } | null;
  /** APPROVAL_DECIDED: how the request was decided, if it can be found. */
  decision: "APPROVED" | "CHANGES_REQUESTED" | null;
}

/** A saved view as the data layer returns it (S52). */
export interface SavedViewRecord {
  id: string;
  ownerId: string;
  surface: SavedViewSurface;
  name: string;
  nameKey: string;
  query: string;
  shared: boolean;
  /** Who made it (S53); null when that person never gave a name. */
  ownerName: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewSavedView {
  ownerId: string;
  surface: SavedViewSurface;
  name: string;
  nameKey: string;
  query: string;
}

export interface WorkspaceContext {
  workspaceId: string;
}

export interface MemberFilter {
  userId?: string;
  role?: Role;
  deactivatedAt?: Date | null;
}

export interface NewMember {
  userId: string;
  role: Role;
  /** The company of a client user; the database refuses it for anyone else. */
  clientId?: string | null;
}

export interface MemberChanges {
  role?: Role;
  deactivatedAt?: Date | null;
}

/** A member with who they are. Only members of this workspace are ever read. */
export interface Person {
  id: string;
  role: Role;
  deactivatedAt: Date | null;
  name: string | null;
  email: string;
}

/** A member, and the client company they belong to if they are a client user. */
export interface MemberWithClient extends Person {
  clientId: string | null;
}

/** A client user of one company; their membership id is `id`. */
export interface ClientUserRecord {
  id: string;
  name: string | null;
  email: string;
  createdAt: Date;
  deactivatedAt: Date | null;
}

export interface NewInvitation {
  email: string;
  role: Role;
  /** The company a client invitation is for; none for any other role. */
  clientId?: string | null;
  invitedById: string;
  tokenHash: string;
  expires: Date;
}

export type InvitationRenewal = Pick<
  NewInvitation,
  "invitedById" | "tokenHash" | "expires"
>;

/** Someone assigned to a client, whatever their role or state is now. */
export interface AssignedMember {
  membershipId: string;
  role: Role;
  deactivatedAt: Date | null;
  name: string | null;
  email: string;
}

export interface ClientRecord {
  id: string;
  name: string;
  createdAt: Date;
  managers: AssignedMember[];
}

export interface ProjectRecord {
  id: string;
  name: string;
  createdAt: Date;
  client: { id: string; name: string; managerIds: string[] };
}

/** What a status does besides its category; never found by name. */
export type StatusRole = "REVIEW" | "CHANGES" | "CLIENT_REVIEW";

export interface StatusRecord {
  id: string;
  name: string;
  category: StatusCategory;
  /** Null for most statuses. */
  role: StatusRole | null;
  position: number;
}

/** A role is optional when adding a status. */
export type NewStatus = Omit<StatusRecord, "id" | "role"> & {
  role?: StatusRole | null;
};

/** Someone a task names, as they are now. */
export interface TaskPerson {
  membershipId: string;
  name: string | null;
  email: string;
  deactivatedAt: Date | null;
}

export interface TaskRecord {
  id: string;
  number: number;
  title: string;
  description: string;
  priority: Priority;
  visibility: Visibility;
  /** Dates are midnight UTC of the day. */
  startDate: Date | null;
  dueDate: Date | null;
  createdAt: Date;
  version: number;
  owner: TaskPerson;
  assignedBy: TaskPerson;
  status: StatusRecord;
  client: { id: string; name: string; managerIds: string[] } | null;
  project: { id: string; name: string } | null;
  /** In the order they were added. */
  watchers: TaskPerson[];
  tags: TagRecord[];
}

export interface TagRecord {
  id: string;
  name: string;
}

export interface NewComment {
  taskId: string;
  authorId: string;
  body: string;
  visibility: Visibility;
  mentionIds: string[];
  /** Written from a no-login approval link (S44). */
  viaLink?: boolean;
}

export interface CommentRecord {
  id: string;
  body: string;
  visibility: Visibility;
  /** Written from a no-login approval link (S44). */
  viaLink: boolean;
  createdAt: Date;
  author: TaskPerson;
  /** Whether the author is on the team or a client user (S33). */
  authorRole: Role;
  mentions: TaskPerson[];
}

/** Which of a task's comments to read. */
export interface CommentFilter {
  sharedOnly: boolean;
  /** Only those older than this one. */
  beforeId?: string;
}

export interface NewTask {
  number: number;
  title: string;
  description: string;
  clientId: string | null;
  projectId: string | null;
  ownerId: string;
  assignedById: string;
  statusId: string;
  priority: Priority;
  visibility: Visibility;
  startDate: Date | null;
  dueDate: Date | null;
}

/** A task's own columns, as a writer needs them. */
export interface TaskRow extends NewTask {
  id: string;
  version: number;
}

/** What may change after creation. */
export type TaskUpdate = Pick<
  NewTask,
  | "title"
  | "description"
  | "ownerId"
  | "assignedById"
  | "statusId"
  | "priority"
  | "visibility"
  | "startDate"
  | "dueDate"
>;

/** Narrows a list of tasks. Each part given must hold. */
export interface TaskFilter {
  ownerId?: string;
  /** Tasks owned by anyone but this membership. */
  notOwnerId?: string;
  /** Tasks this membership assigned. */
  assignedById?: string;
  /** Only tasks whose status has this role. */
  statusRole?: StatusRole;
  /** An empty list matches nothing. */
  clientIds?: string[];
  /** Tasks this membership owns or watches. */
  involving?: string;
  /** Calendar days (midnight UTC), both ends included. Undated never match. */
  due?: { from?: Date; to?: Date };
  /** Only tasks whose status is in one of these categories. */
  categories?: StatusCategory[];
  /** Only tasks whose status is in none of these categories. */
  notCategories?: StatusCategory[];
  // The dashboard's user filters (E06). Each list is "any of" within itself,
  // an empty list matches nothing, and all of them (and the times below) are
  // ANDed with every field above, so the viewer's own scope (`clientIds`,
  // `involving`) is never widened by what a user asks for.
  inClients?: string[];
  inProjects?: string[];
  inOwners?: string[];
  inAssignedBy?: string[];
  inStatuses?: string[];
  inPriorities?: Priority[];
  inApprovalStates?: TaskApprovalState[];
  /** Tasks with at least one of these tags. */
  inTags?: string[];
  /** Became their current status at or after this instant. */
  statusChangedFrom?: Date;
  /** Became their current status before this instant. */
  statusChangedBefore?: Date;
  /** Last updated before this instant. */
  updatedBefore?: Date;
  /**
   * Only the tasks of one group (S51): this client, project, owner or status;
   * a null key is "no client" or "no project". ANDed like the rest.
   */
  inGroup?: { by: GroupBy; key: string | null };
  /** Only these task numbers (the Calendar's chips, S56). ANDed like the rest. */
  inNumbers?: number[];
}

/** How many of a filter's tasks are due on one day (S56). */
export interface DueCount {
  /** The day, midnight UTC. */
  day: Date;
  count: number;
}

/** What one line of a task list shows. */
export interface TaskLine {
  number: number;
  title: string;
  priority: Priority;
  dueDate: Date | null;
  /** What a one-tap change is checked against. */
  version: number;
  approvalState: TaskApprovalState;
  /** Tag names, in the order they were added. */
  tags: string[];
  hasDeliverable: boolean;
  /** The owner's membership id: who may move it on the board (S55). */
  ownerId: string;
  owner: { name: string | null; email: string };
  assignedBy: { name: string | null; email: string };
  status: { id: string; name: string; category: StatusCategory };
  client: { name: string } | null;
  project: { name: string } | null;
  /** False unless a watcher was asked about. */
  watching: boolean;
}

/** How the attention panel puts the worst task of a group first. */
export type WorstOrder =
  | "due"
  | "status-changed"
  | "updated"
  | "approval-requested";

/** What one row of the attention panel shows (S48). */
export interface AttentionLine {
  number: number;
  title: string;
  dueDate: Date | null;
  statusChangedAt: Date;
  updatedAt: Date;
  /** When the waiting request was sent; only for "approval-requested". */
  requestedAt: Date | null;
  owner: { name: string | null; email: string };
  client: { name: string } | null;
  project: { name: string } | null;
}

/** What the client portal's project list needs of a Shared task. */
export interface SharedTaskLine {
  number: number;
  title: string;
  dueDate: Date | null;
  status: Pick<StatusRecord, "name" | "category" | "role">;
  project: { id: string; name: string } | null;
  /** An approval request waits for the client's decision. */
  awaiting: boolean;
}

/**
 * A Shared task as the portal Home counts it: when the client could first
 * see it in its present form (the latest time it was made Shared) and when it
 * last changed status, both from the activity log. A task whose log has no such
 * entry falls back to the time it was created.
 */
export interface HomeTaskLine extends SharedTaskLine {
  sharedAt: Date;
  statusChangedAt: Date;
}

/**
 * The raw material of the portal Activity log (S39) for one client company: its
 * Shared tasks and, of them, only the kinds of record the log may draw on. Names
 * only; never an email address, a comment text or an Internal record.
 */
export interface PortalFeedSource {
  tasks: { id: string; number: number; title: string; createdAt: Date }[];
  /** Only "visibility" and "status" entries, oldest first. */
  entries: {
    id: string;
    taskId: string;
    field: string;
    oldValue: string | null;
    newValue: string | null;
    createdAt: Date;
    sequence: number;
    actor: { membershipId: string; name: string | null };
  }[];
  /** Shared comments only; the text is not read. */
  comments: {
    id: string;
    taskId: string;
    createdAt: Date;
    author: { membershipId: string; name: string | null };
  }[];
  /** Versions that were shared with the client. */
  versions: { id: string; taskId: string; version: number; sharedAt: Date }[];
  /** Requests about shared versions, in any state. */
  approvals: {
    id: string;
    taskId: string;
    status: ApprovalState;
    requestedAt: Date;
    decidedAt: Date | null;
    version: number;
    decidedBy: { membershipId: string; name: string | null } | null;
  }[];
}

/** A file or a link, as stored. */
export interface NewDeliverable {
  taskId: string;
  kind: "FILE" | "LINK";
  url: string | null;
  fileName: string | null;
  size: number | null;
  storageKey: string | null;
  addedById: string;
}

export interface DeliverableRow extends NewDeliverable {
  id: string;
  /** 1, 2, 3 ... for each task. */
  version: number;
  /** When it was shared with the client; null while internal only. */
  sharedAt: Date | null;
  createdAt: Date;
}

export interface DeliverableRecord extends DeliverableRow {
  addedBy: TaskPerson;
}

export type ApprovalState =
  | "PENDING"
  | "APPROVED"
  | "CHANGES_REQUESTED"
  | "SUPERSEDED";

/** The request waiting for a decision, as a writer needs it. */
export interface PendingApproval {
  id: string;
  taskId: string;
  deliverableId: string;
  requestedById: string;
  requestedAt: Date;
  /** The task's status before it was sent; null if not recorded. */
  statusBeforeId: string | null;
}

/** A request to the client about one version, and what came of it. */
export interface ApprovalRecord {
  id: string;
  deliverableId: string;
  status: ApprovalState;
  requestedAt: Date;
  requestedBy: TaskPerson;
  decidedAt: Date | null;
  decidedBy: (TaskPerson & { role: Role }) | null;
  /** How the decision arrived; null until decided. */
  decidedVia: DecisionChannel | null;
  note: string | null;
  supersededByVersion: number | null;
}

/**
 * A request as the client portal's inbox reads it: the company's own, on a
 * Shared task, about a version that was shared. Names only, no email.
 */
export interface InboxApproval {
  id: string;
  status: ApprovalState;
  requestedAt: Date;
  decidedAt: Date | null;
  note: string | null;
  supersededByVersion: number | null;
  /** When the newer version that replaced it was shared, if one did. */
  replacedAt: Date | null;
  requestedBy: { name: string | null };
  decidedBy: { membershipId: string; name: string | null } | null;
  deliverable: Pick<
    DeliverableRow,
    "id" | "version" | "kind" | "url" | "fileName" | "size"
  >;
  task: {
    number: number;
    title: string;
    dueDate: Date | null;
    status: Pick<StatusRecord, "name" | "category" | "role">;
    project: { name: string } | null;
    /** Another request waits on this task now. */
    awaiting: boolean;
  };
}

/** How a decision reached the app: the portal, or a no-login link (E05). */
export type DecisionChannel = "PORTAL" | "TOKEN";

/** A no-login approval link as stored; the token itself never is (S43). */
export interface ApprovalLinkRow {
  id: string;
  approvalId: string;
  membershipId: string;
  expiresAt: Date;
  usedAt: Date | null;
  revokedAt: Date | null;
}

/**
 * What decides whether an approval link still works, read in one go: the
 * request, its task and version, and the recipient as they are now.
 */
/**
 * What the no-login approval page may show of one request (S44): names only, no
 * email address or phone number, no other task, no history.
 */
export interface ApprovalLinkView {
  workspaceName: string;
  /** The recipient's company. */
  company: string;
  recipientName: string | null;
  approval: {
    id: string;
    status: ApprovalState;
    requestedAt: Date;
    requestedByName: string | null;
    decidedAt: Date | null;
    decidedVia: DecisionChannel | null;
    decidedBy: { membershipId: string; name: string | null; role: Role } | null;
  };
  task: { number: number; title: string; dueDate: Date | null };
  deliverable: Pick<
    DeliverableRow,
    "id" | "version" | "kind" | "url" | "fileName" | "size" | "storageKey"
  >;
}

export interface ApprovalLinkScope {
  approval: {
    status: ApprovalState;
    decidedAt: Date | null;
    /** Whether the version asked about was shared with the client. */
    shared: boolean;
  };
  task: {
    number: number;
    clientId: string | null;
    visibility: Visibility;
  };
  recipient: {
    role: Role;
    clientId: string | null;
    deactivatedAt: Date | null;
  };
}

/** A client user a request may go to. Never carries the phone number. */
export interface RequestRecipient {
  /** The membership id. */
  id: string;
  /** The person, for the WhatsApp outbox. */
  userId: string;
  name: string | null;
  email: string;
  deactivatedAt: Date | null;
  /** Whether they have a number and an opt-in nobody has withdrawn. */
  whatsapp: boolean;
}

export type MessageChannel = "EMAIL" | "WHATSAPP";

/** The request itself (S42), its one reminder, or the alert to a manager (S46). */
export type MessageKind = "REQUEST" | "REMINDER" | "ALERT";

export interface NewApprovalMessage {
  approvalId: string;
  membershipId: string;
  channel: MessageChannel;
  /** Defaults to the request. */
  kind?: MessageKind;
  /** The outbox row holding the message; null if it was not queued. */
  outboxId: string | null;
  skippedReason: "no-consent" | "deactivated" | null;
  /** When it was made; defaults to now (a job passes its own clock). */
  createdAt?: Date;
}

export interface ApprovalMessageRecord {
  id: string;
  approvalId: string;
  membershipId: string;
  channel: MessageChannel;
  kind: MessageKind;
  outboxId: string | null;
  skippedReason: "no-consent" | "deactivated" | null;
  /** What the History was last told about it (S46). */
  loggedState: string | null;
  retriedAt: Date | null;
  createdAt: Date;
  recipient: {
    name: string | null;
    email: string;
    role: Role;
    createdAt: Date;
  };
  approval: { taskId: string; status: ApprovalState };
}

/** A request, its task and its version as the reminder job reads them (S46). */
export interface ReminderFacts {
  id: string;
  status: ApprovalState;
  requestedAt: Date;
  requestedById: string;
  supersededByVersion: number | null;
  /** When the job took the reminder up; null until then. */
  reminderHandledAt: Date | null;
  task: {
    id: string;
    number: number;
    title: string;
    visibility: Visibility;
    clientId: string | null;
  };
  deliverable: {
    version: number;
    kind: "FILE" | "LINK";
    url: string | null;
    fileName: string | null;
  };
}

export interface NewActivity {
  entityType: string;
  entityId: string;
  actorId: string;
  source: ChangeSource;
  field: string;
  oldValue: string | null;
  newValue: string | null;
  /** When it happened; defaults to now (a job passes its own clock). */
  createdAt?: Date;
}

export interface ActivityRecord extends NewActivity {
  id: string;
  createdAt: Date;
}

export interface ActivityPage {
  take?: number;
  /** Only entries older than the one with this id. */
  beforeId?: string;
  /** Fields left out altogether. */
  without?: string[];
  /** Leaves out what was written at this moment, apart from `keep`. */
  fold?: { at: Date; keep: string };
}

export interface ScopedData {
  workspace: {
    get(): Promise<Workspace>;
    update(changes: {
      name?: string;
      /** The status a client's approval moves a task to; null for the default. */
      postApprovalStatusId?: string | null;
    }): Promise<Workspace>;
  };
  members: {
    list(filter?: MemberFilter): Promise<Membership[]>;
    get(id: string): Promise<Membership>;
    create(member: NewMember): Promise<Membership>;
    /** Returns how many were created. */
    createMany(members: NewMember[]): Promise<number>;
    update(id: string, changes: MemberChanges): Promise<Membership>;
    delete(id: string): Promise<void>;
    /**
     * Locks the membership until the transaction ends and returns it as it is
     * then; null if it is not here.
     */
    hold(id: string): Promise<Membership | null>;
    /** Everyone with a membership here, oldest first. */
    people(): Promise<Person[]>;
    findByEmail(email: string): Promise<MemberWithClient | null>;
    /** The client users of one company, oldest first, deactivated ones too. */
    clientUsers(clientId: string): Promise<ClientUserRecord[]>;
    /**
     * The client users of one company, oldest first, as a request needs them:
     * with whether WhatsApp may be used (never the number).
     */
    requestRecipients(clientId: string): Promise<RequestRecipient[]>;
    /**
     * These people as an instant message needs them (E07 S60): where to send it
     * and whether they may be sent WhatsApp. Never the number. Unknown ids are
     * left out.
     */
    contacts(ids: string[]): Promise<RequestRecipient[]>;
  };
  invitations: {
    /** Newest first, accepted ones included. */
    list(): Promise<Invitation[]>;
    /** Pending ones for one client company, newest first. */
    listPendingForClient(clientId: string): Promise<Invitation[]>;
    get(id: string): Promise<Invitation>;
    findByEmail(email: string): Promise<Invitation | null>;
    create(invitation: NewInvitation): Promise<Invitation>;
    /** A new link for a pending invitation; null once it has been accepted. */
    renew(id: string, changes: InvitationRenewal): Promise<Invitation | null>;
    setEmailFailed(id: string, emailFailed: boolean): Promise<void>;
    /** Deletes a pending invitation; "accepted" leaves it alone. */
    cancel(id: string): Promise<"cancelled" | "accepted">;
    delete(id: string): Promise<void>;
  };
  clients: {
    /** A to Z, ignoring case. */
    list(): Promise<ClientRecord[]>;
    /** Only those the membership is assigned to. */
    listManagedBy(membershipId: string): Promise<ClientRecord[]>;
    /** Only those the membership owns a task for. */
    listWithTasksOwnedBy(membershipId: string): Promise<ClientRecord[]>;
    get(id: string): Promise<ClientRecord>;
    /**
     * Whether the membership is assigned, locking the assignment until the
     * transaction ends so that it cannot be removed meanwhile.
     */
    holdManager(id: string, membershipId: string): Promise<boolean>;
    /** Locks all of the membership's assignments until the transaction ends. */
    holdManagedBy(membershipId: string): Promise<void>;
    /** Ignoring case. */
    findByName(name: string): Promise<ClientRecord | null>;
    create(name: string): Promise<ClientRecord>;
    rename(id: string, name: string): Promise<ClientRecord>;
    addManagers(id: string, membershipIds: string[]): Promise<void>;
    removeManagers(id: string, membershipIds: string[]): Promise<void>;
  };
  projects: {
    /** A to Z, ignoring case. */
    list(): Promise<ProjectRecord[]>;
    /** Only those of clients the membership is assigned to. */
    listManagedBy(membershipId: string): Promise<ProjectRecord[]>;
    /** Only those the membership owns a task in. */
    listWithTasksOwnedBy(membershipId: string): Promise<ProjectRecord[]>;
    listForClient(clientId: string): Promise<ProjectRecord[]>;
    get(id: string): Promise<ProjectRecord>;
    /** Among one client's projects, ignoring case. */
    findByName(clientId: string, name: string): Promise<ProjectRecord | null>;
    create(clientId: string, name: string): Promise<ProjectRecord>;
  };
  statuses: {
    /** In the workspace's order. */
    list(): Promise<StatusRecord[]>;
    /** Skips names the workspace already has. */
    createMany(statuses: NewStatus[]): Promise<void>;
    create(status: NewStatus): Promise<void>;
    rename(id: string, name: string): Promise<void>;
    place(id: string, position: number): Promise<void>;
    /** Only a status no task has. */
    remove(id: string): Promise<void>;
    /** How many tasks have each status; those with none are left out. */
    taskCounts(): Promise<{ statusId: string; count: number }[]>;
  };
  tasks: {
    /** Every task with the status. */
    withStatus(statusId: string): Promise<{ id: string; version: number }[]>;
    /**
     * Gives the tasks of one status that are at `version` another status, and
     * raises their version.
     */
    moveStatus(from: string, version: number, to: string): Promise<void>;
    /** The first of `count` numbers in a row, all taken. */
    reserveNumbers(count: number): Promise<number>;
    createMany(tasks: NewTask[]): Promise<{ id: string; number: number }[]>;
    findByNumber(number: number): Promise<TaskRecord | null>;
    /**
     * The client portal's lookup: only a Shared task of this client company.
     * Null alike for every other task, whatever the reason.
     */
    findSharedOf(
      clientId: string,
      number: number,
    ): Promise<TaskRecord | null>;
    /**
     * The client portal's list: every Shared task of this client company, and
     * only the columns the list shows. Unordered.
     */
    listSharedOf(clientId: string): Promise<SharedTaskLine[]>;
    /** The same tasks with the moments the portal Home counts by. */
    homeOf(clientId: string): Promise<HomeTaskLine[]>;
    /** Without relations, so that it is safe inside a transaction. */
    find(number: number): Promise<TaskRow | null>;
    count(filter: TaskFilter): Promise<number>;
    /**
     * How many of the tasks a filter holds fall in each group: one groupBy on
     * the filtered set, then the names of those groups only (each id comes from
     * a task the filter holds, so no name outside the viewer's scope is read).
     * Unordered; groups with no task are not listed.
     */
    groupCounts(filter: TaskFilter, by: GroupBy): Promise<GroupCount[]>;
    /**
     * How many of the tasks a filter holds are due on each day (one groupBy).
     * Unordered; undated tasks and days with no task are not listed.
     */
    dueCounts(filter: TaskFilter): Promise<DueCount[]>;
    /**
     * The number and due date of the first `take` dated tasks a filter holds,
     * by due date then number: where the Calendar's chips come from (S56).
     */
    dueNumbers(
      filter: TaskFilter,
      take: number,
    ): Promise<{ number: number; dueDate: Date }[]>;
    /** Membership ids that own, and that assigned, the tasks a filter holds. */
    peopleOf(filter: TaskFilter): Promise<{
      owners: string[];
      assigners: string[];
    }>;
    /**
     * The first `take` tasks a filter holds, worst first: longest overdue,
     * longest in its status, least recently updated, or oldest request; ties
     * by number.
     */
    worst(
      filter: TaskFilter,
      order: WorstOrder,
      take: number,
    ): Promise<AttentionLine[]>;
    /** By due date, undated last either way; then by number, same direction. */
    page(
      filter: TaskFilter,
      options: {
        latestFirst: boolean;
        skip: number;
        take: number;
        /** Marks the lines this membership watches. */
        watcherId?: string;
      },
    ): Promise<TaskLine[]>;
    /**
     * Writes only if the task is still at `version`, and raises it. False if it
     * has moved on.
     */
    update(id: string, version: number, next: TaskUpdate): Promise<boolean>;
    /** Whether the membership owns a task, narrowed to a client or project. */
    isOwner(
      membershipId: string,
      within?: { clientId?: string; projectId?: string },
    ): Promise<boolean>;
    /**
     * Inside a transaction: makes others creating or editing tasks here wait
     * until it ends. Taken before any other lock.
     */
    holdNumbering(): Promise<void>;
    /** The next short-ID number. A rolled-back transaction gives it back. */
    nextNumber(): Promise<number>;
    /**
     * Returns only the id: reading relations side by side inside a transaction
     * would overlap queries on its one connection.
     */
    create(task: NewTask): Promise<{ id: string }>;
  };
  watchers: {
    /** Membership ids watching the task. */
    ids(taskId: string): Promise<string[]>;
    /** False if they were watching already. */
    add(taskId: string, membershipId: string): Promise<boolean>;
    /** False if they were not watching. */
    remove(taskId: string, membershipId: string): Promise<boolean>;
  };
  /**
   * Saved views (S52). Reads and writes are by id or by owner; who may use or
   * change a row is decided by src/server/work/saved-views.ts.
   */
  savedViews: {
    /** One person's views of one page, A to Z. */
    listOwn(ownerId: string, surface: SavedViewSurface): Promise<SavedViewRecord[]>;
    /** Views of one page that people other than `exceptOwnerId` have shared, A to Z. */
    listShared(
      exceptOwnerId: string,
      surface: SavedViewSurface,
    ): Promise<SavedViewRecord[]>;
    /** Null for an id of no view in this workspace. */
    get(id: string): Promise<SavedViewRecord | null>;
    countOwn(ownerId: string, surface: SavedViewSurface): Promise<number>;
    /** Throws NameTakenError for a name that person already has on that page. */
    create(view: NewSavedView & { shared?: boolean }): Promise<SavedViewRecord>;
    /** Throws NotFoundError, or NameTakenError for a rename onto another view. */
    update(
      id: string,
      changes: {
        name?: string;
        nameKey?: string;
        query?: string;
        shared?: boolean;
      },
    ): Promise<SavedViewRecord>;
    /** False if there was no such view. */
    delete(id: string): Promise<boolean>;
  };
  notifications: {
    /** Null for an id of no task in this workspace. */
    taskAccess(taskId: string): Promise<TaskAccess | null>;
    /**
     * Stores each notification unless the recipient already has one with its
     * key (ON CONFLICT DO NOTHING, so a repeat or a race stores one and does not
     * abort the caller's transaction). Returns the rows it stored, so that a
     * repeat returns none.
     */
    insertMany(
      rows: NewNotification[],
      createdAt: Date,
    ): Promise<{ id: string; recipientId: string }[]>;
    /**
     * What an instant message says about a task. Null for an id of no task in
     * this workspace. The client's name is read here, so a message names only
     * what the task says now.
     */
    taskFacts(taskId: string): Promise<{
      number: number;
      title: string;
      dueDate: Date | null;
      clientName: string | null;
    } | null>;
    /**
     * The open (not Done, not Parked) tasks due before `today`, by task number,
     * the first `take` after number `after` (E07 S62).
     */
    overdueTasks(
      today: Date,
      after: number,
      take: number,
    ): Promise<EscalationTask[]>;
    /** One task as the escalation reads it, now. Null for an id of no task here. */
    escalationTask(taskId: string): Promise<EscalationTask | null>;
    /** The stored notifications under these once-only keys, whoever they are for. */
    keyed(
      dedupeKeys: string[],
    ): Promise<{ recipientId: string; dedupeKey: string; createdAt: Date }[]>;
    /**
     * The reads and marks below are the inbox: they leave out rows stored with
     * `inApp` false.
     */
    /** One person's notifications, newest first. */
    list(
      recipientId: string,
      page: { skip: number; take: number },
    ): Promise<NotificationLine[]>;
    /** One of the person's own; null for anyone else's or an unknown id. */
    find(recipientId: string, id: string): Promise<NotificationLine | null>;
    /** `unread` stops counting at `ceiling` (more than that is all anyone shows). */
    counts(
      recipientId: string,
      ceiling: number,
    ): Promise<{ unread: number; total: number }>;
    /** Marks one of the person's own as read. False if they have no such one. */
    markRead(recipientId: string, id: string, now: Date): Promise<boolean>;
    /** Marks all of the person's own unread ones as read; how many changed. */
    markAllRead(recipientId: string, now: Date): Promise<number>;
  };
  notificationPreferences: {
    /** The stored choices of these people (only what differs from the start). */
    listFor(membershipIds: string[]): Promise<NotificationPreferenceRecord[]>;
    /**
     * Makes these the person's only stored choices. Call it inside a
     * transaction that holds their membership.
     */
    replace(
      membershipId: string,
      rows: Omit<NotificationPreferenceRecord, "membershipId">[],
    ): Promise<void>;
  };
  tags: {
    /** Every tag of the workspace, A to Z. */
    list(): Promise<TagRecord[]>;
    /** The tags that at least one task a filter holds carries, A to Z. */
    onTasksOf(filter: TaskFilter): Promise<TagRecord[]>;
    /** Without relations, so that it is safe inside a transaction. */
    onTask(taskId: string): Promise<TagRecord[]>;
    /** The tag of that name ignoring case, made if there is none. */
    ensure(name: string): Promise<TagRecord>;
    attach(taskId: string, tagId: string): Promise<void>;
    detach(taskId: string, tagId: string): Promise<void>;
  };
  /** Comments are only ever added. */
  comments: {
    create(comment: NewComment): Promise<{ id: string }>;
    get(id: string): Promise<CommentRecord>;
    /** Newest first. */
    latest(
      taskId: string,
      filter: CommentFilter,
      take: number,
    ): Promise<CommentRecord[]>;
    count(taskId: string, filter: CommentFilter): Promise<number>;
  };
  /** Versions: a task has any number, the highest being the current one. */
  deliverables: {
    /** The current version, with who added it. Not for use inside a transaction. */
    onTask(taskId: string): Promise<DeliverableRecord | null>;
    /**
     * Every version, newest first, with who added each. Only the shared ones
     * if asked. Not for use inside a transaction.
     */
    versions(
      taskId: string,
      only?: { shared: true },
    ): Promise<DeliverableRecord[]>;
    /** The current version, without relations, so that it is safe inside a transaction. */
    find(taskId: string): Promise<DeliverableRow | null>;
    /** One version of this task by id; without relations. */
    version(taskId: string, id: string): Promise<DeliverableRow | null>;
    usesKey(storageKey: string): Promise<boolean>;
    /** Becomes the next version number of the task. */
    create(
      deliverable: NewDeliverable,
    ): Promise<{ id: string; version: number }>;
    remove(id: string): Promise<void>;
    /** Marks a version as shared with the client now; one already shared is left alone. */
    markShared(id: string): Promise<void>;
  };
  /** Requests for a decision on a version; made in S35, decided in S37. */
  approvals: {
    /** Newest first, with who asked and who decided. */
    onTask(taskId: string): Promise<ApprovalRecord[]>;
    /** The request waiting for a decision, without relations; null if none. */
    pending(taskId: string): Promise<PendingApproval | null>;
    /** Whether a request waits for a decision. */
    hasPending(taskId: string): Promise<boolean>;
    /** A new PENDING request. At most one can wait on a task. */
    create(request: {
      taskId: string;
      deliverableId: string;
      requestedById: string;
      statusBeforeId: string | null;
    }): Promise<{ id: string }>;
    /** Closes a request that still waits; false if it no longer does. */
    withdraw(id: string): Promise<boolean>;
    /**
     * Records a decision on a request that still waits, through the portal
     * unless `via` says otherwise; false if it no longer does (nothing is
     * written then). The database revokes the request's links as it closes.
     */
    decide(
      id: string,
      decision: {
        status: "APPROVED" | "CHANGES_REQUESTED";
        decidedById: string;
        note: string | null;
        via?: DecisionChannel;
      },
    ): Promise<boolean>;
    /** A request with its task and version, for the reminder job; null if none. */
    reminderFacts(id: string): Promise<ReminderFacts | null>;
    /**
     * Takes the one reminder up: true only for the first caller, and only while
     * the request still waits. The marker that keeps the reminder to one.
     */
    claimReminder(id: string, at: Date): Promise<boolean>;
    /** One request of this workspace by id; null if there is none. */
    find(id: string): Promise<{
      id: string;
      taskId: string;
      status: ApprovalState;
      deliverableId: string;
    } | null>;
    /** The portal inbox: this company's waiting requests, newest sent first. */
    waitingOf(clientId: string): Promise<InboxApproval[]>;
    /**
     * Decided requests and ones replaced by a newer version (not withdrawn
     * ones), newest first, at most `take`.
     */
    decidedOf(clientId: string, take: number): Promise<InboxApproval[]>;
    /** One request of this company in any state, withdrawn ones too. */
    inboxFind(clientId: string, id: string): Promise<InboxApproval | null>;
  };
  /**
   * No-login approval links (S43). Looking one up by its hash happens in
   * src/server/identity, before the workspace is known; the rest is here.
   */
  approvalLinks: {
    create(link: {
      approvalId: string;
      membershipId: string;
      tokenHash: string;
      expiresAt: Date;
    }): Promise<{ id: string }>;
    /**
     * Locks the link until the transaction ends and returns it as it is then;
     * null if it is not here.
     */
    hold(id: string): Promise<ApprovalLinkRow | null>;
    /** Null if the request or the recipient is not in this workspace. */
    scope(
      approvalId: string,
      membershipId: string,
    ): Promise<ApprovalLinkScope | null>;
    /** What the no-login page shows; null if it is not in this workspace. */
    view(
      approvalId: string,
      membershipId: string,
    ): Promise<ApprovalLinkView | null>;
    /** Revokes every working link of a request; returns how many. */
    revoke(approvalId: string): Promise<number>;
    /** Marks the link a decision was made with. */
    markUsed(id: string): Promise<void>;
  };
  /** What was sent for each request, and to whom (S42). */
  approvalMessages: {
    create(messages: NewApprovalMessage[]): Promise<void>;
    /**
     * One request's messages, by recipient (oldest first) then channel; of the
     * given kinds only, else of every kind.
     */
    listFor(
      approvalId: string,
      kinds?: readonly MessageKind[],
    ): Promise<ApprovalMessageRecord[]>;
    find(id: string): Promise<ApprovalMessageRecord | null>;
    /** Notes a manual Retry. */
    markRetried(id: string, at: Date): Promise<void>;
    /**
     * Notes what the History was told, only if it was last told `from`; false if
     * another run got there first.
     */
    markLogged(id: string, from: string | null, to: string): Promise<boolean>;
  };
  /**
   * Adds to the outbox and the job queue in this transaction, so that they are
   * committed or rolled back with the caller's own writes. Nothing here reads
   * them back, and nothing is delivered: that happens after the commit.
   */
  outbox: {
    /** Returns the id of the outbox row. */
    email(message: {
      to: string;
      subject: string;
      body: string;
    }): Promise<string>;
    whatsapp(message: {
      userId: string;
      template: string;
      params: Record<string, string>;
    }): Promise<string>;
    /**
     * Does nothing if a job with this dedupeKey exists. True if this call
     * created the job, false if it was already there (the once-only claim).
     */
    job(job: {
      kind: string;
      dedupeKey: string;
      runAt: Date;
      payload?: Record<string, string>;
    }): Promise<boolean>;
  };
  /** The activity log: entries are only ever added. */
  activity: {
    append(entries: NewActivity[]): Promise<void>;
    /** Newest first. */
    listFor(
      entityType: string,
      entityId: string,
      page?: ActivityPage,
    ): Promise<ActivityRecord[]>;
    /** When the first entry for this field was written, if there is one. */
    firstAt(
      entityType: string,
      entityId: string,
      field: string,
    ): Promise<Date | null>;
    /**
     * The portal Activity log's sources (S39): this client company's Shared
     * tasks and the whitelisted kinds of record about them. Unordered.
     */
    portalFeed(clientId: string): Promise<PortalFeedSource>;
  };
}

export interface WorkspaceData extends ScopedData {
  /** Runs `fn` atomically with the same workspace scope. */
  transaction<T>(fn: (data: ScopedData) => Promise<T>): Promise<T>;
}

type GuardedClient = ReturnType<typeof withTenantGuard>;
type Delegates = Pick<
  GuardedClient,
  | "workspace"
  | "membership"
  | "invitation"
  | "clientCompany"
  | "clientManager"
  | "project"
  | "taskStatus"
  | "task"
  | "activityEntry"
  | "taskWatcher"
  | "tag"
  | "savedView"
  | "notification"
  | "notificationPreference"
  | "taskTag"
  | "comment"
  | "commentMention"
  | "deliverable"
  | "approval"
  | "approvalLinkToken"
  | "approvalMessage"
  | "outboundEmail"
  | "outboundWhatsApp"
  | "scheduledJob"
>;

// What the overdue escalation (S62) needs of a task.
const ESCALATION_TASK = {
  id: true,
  number: true,
  title: true,
  dueDate: true,
  ownerId: true,
  clientId: true,
  client: { select: { name: true } },
  status: { select: { name: true, category: true } },
} as const;

function escalationTaskOf(row: {
  id: string;
  number: number;
  title: string;
  dueDate: Date | null;
  ownerId: string;
  clientId: string | null;
  client: { name: string } | null;
  status: { name: string; category: StatusCategory };
}): EscalationTask {
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    dueDate: row.dueDate,
    ownerId: row.ownerId,
    clientId: row.clientId,
    clientName: row.client?.name ?? null,
    statusName: row.status.name,
    category: row.status.category,
  };
}

// What an inbox row needs of the notification, its actor and its task.
const NOTIFICATION_LINE = {
  id: true,
  event: true,
  dedupeKey: true,
  createdAt: true,
  readAt: true,
  actor: {
    select: {
      role: true,
      user: { select: { name: true, email: true } },
      client: { select: { name: true } },
    },
  },
  task: {
    select: {
      id: true,
      number: true,
      title: true,
      ownerId: true,
      clientId: true,
      client: { select: { name: true } },
      watchers: { select: { membershipId: true } },
      owner: {
        select: { deactivatedAt: true, user: { select: { name: true, email: true } } },
      },
    },
  },
} as const;

/**
 * Adds what the once-only key names: the comment of a mention and the decision
 * of an approval. Two reads for the whole page, never one per row.
 */
async function notificationLines(
  db: Delegates,
  workspaceId: string,
  rows: {
    id: string;
    event: NotificationEvent;
    dedupeKey: string;
    createdAt: Date;
    readAt: Date | null;
    actor: {
      role: Role;
      user: { name: string | null; email: string };
      client: { name: string } | null;
    } | null;
    task: {
      id: string;
      number: number;
      title: string;
      ownerId: string;
      clientId: string | null;
      client: { name: string } | null;
      watchers: { membershipId: string }[];
      owner: {
        deactivatedAt: Date | null;
        user: { name: string | null; email: string };
      };
    };
  }[],
): Promise<NotificationLine[]> {
  // mention:<comment>:<recipient> and decision:<approval>
  const idIn = (event: NotificationEvent, part: number) =>
    rows
      .filter((row) => row.event === event)
      .map((row) => row.dedupeKey.split(":")[part])
      .filter(isUsableId);
  const commentIds = idIn("MENTIONED", 1);
  const approvalIds = idIn("APPROVAL_DECIDED", 1);
  const [comments, approvals] = await Promise.all([
    commentIds.length
      ? db.comment.findMany({
          where: { workspaceId, id: { in: commentIds } },
          select: { id: true, body: true, visibility: true },
        })
      : [],
    approvalIds.length
      ? db.approval.findMany({
          where: { workspaceId, id: { in: approvalIds } },
          select: { id: true, status: true },
        })
      : [],
  ]);
  return rows.map((row) => {
    const source = row.dedupeKey.split(":")[1];
    const comment =
      row.event === "MENTIONED"
        ? comments.find((one) => one.id === source)
        : undefined;
    const status =
      row.event === "APPROVAL_DECIDED"
        ? approvals.find((one) => one.id === source)?.status
        : undefined;
    return {
      id: row.id,
      event: row.event,
      dedupeKey: row.dedupeKey,
      createdAt: row.createdAt,
      readAt: row.readAt,
      actor: row.actor && {
        name: row.actor.user.name,
        email: row.actor.user.email,
        role: row.actor.role,
        company: row.actor.client?.name ?? null,
      },
      task: {
        id: row.task.id,
        number: row.task.number,
        title: row.task.title,
        ownerId: row.task.ownerId,
        clientId: row.task.clientId,
        clientName: row.task.client?.name ?? null,
        watcherIds: row.task.watchers.map((watcher) => watcher.membershipId),
        ownerName: row.task.owner.deactivatedAt
          ? null
          : row.task.owner.user.name?.trim() || row.task.owner.user.email,
      },
      comment: comment
        ? { body: comment.body, visibility: comment.visibility }
        : null,
      decision:
        status === "APPROVED" || status === "CHANGES_REQUESTED" ? status : null,
    };
  });
}

// A fixed selection: nothing else about a user leaves this layer.
const PERSON = {
  id: true,
  role: true,
  deactivatedAt: true,
  user: { select: { name: true, email: true } },
} as const;

const asPerson = ({
  user,
  ...membership
}: {
  id: string;
  role: Role;
  deactivatedAt: Date | null;
  user: { name: string | null; email: string };
}): Person => ({ ...membership, ...user });

// Composite foreign keys keep everything reached from these in the workspace.
const CLIENT = {
  id: true,
  name: true,
  createdAt: true,
  managers: {
    select: { membershipId: true, membership: { select: PERSON } },
    orderBy: [{ createdAt: "asc" }, { membershipId: "asc" }],
  },
} satisfies Prisma.ClientCompanySelect;

const PROJECT = {
  id: true,
  name: true,
  createdAt: true,
  client: {
    select: {
      id: true,
      name: true,
      managers: { select: { membershipId: true } },
    },
  },
} satisfies Prisma.ProjectSelect;

const STATUS = {
  id: true,
  name: true,
  category: true,
  role: true,
  position: true,
} satisfies Prisma.TaskStatusSelect;

const TASK = {
  id: true,
  number: true,
  title: true,
  description: true,
  priority: true,
  visibility: true,
  startDate: true,
  dueDate: true,
  createdAt: true,
  version: true,
  owner: { select: PERSON },
  assignedBy: { select: PERSON },
  status: { select: STATUS },
  client: PROJECT.client,
  project: { select: { id: true, name: true } },
  watchers: {
    select: { membership: { select: PERSON } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
  tags: {
    select: { tag: { select: { id: true, name: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
} satisfies Prisma.TaskSelect;

const DELIVERABLE_ROW = {
  id: true,
  taskId: true,
  kind: true,
  url: true,
  fileName: true,
  size: true,
  storageKey: true,
  addedById: true,
  version: true,
  sharedAt: true,
  createdAt: true,
} satisfies Prisma.DeliverableSelect;

const APPROVAL = {
  id: true,
  deliverableId: true,
  status: true,
  requestedAt: true,
  requestedBy: { select: PERSON },
  decidedAt: true,
  decidedBy: { select: PERSON },
  decidedVia: true,
  note: true,
  supersededByVersion: true,
} satisfies Prisma.ApprovalSelect;

const APPROVAL_MESSAGE = {
  id: true,
  approvalId: true,
  membershipId: true,
  channel: true,
  kind: true,
  outboxId: true,
  skippedReason: true,
  loggedState: true,
  retriedAt: true,
  createdAt: true,
  membership: {
    select: {
      createdAt: true,
      role: true,
      user: { select: { name: true, email: true } },
    },
  },
  approval: { select: { taskId: true, status: true } },
} satisfies Prisma.ApprovalMessageSelect;

const asApprovalMessage = ({
  membership,
  skippedReason,
  ...row
}: Prisma.ApprovalMessageGetPayload<{
  select: typeof APPROVAL_MESSAGE;
}>): ApprovalMessageRecord => ({
  ...row,
  skippedReason:
    skippedReason === "no-consent" || skippedReason === "deactivated"
      ? skippedReason
      : null,
  recipient: {
    name: membership.user.name,
    email: membership.user.email,
    role: membership.role,
    createdAt: membership.createdAt,
  },
});

const APPROVAL_LINK = {
  id: true,
  approvalId: true,
  membershipId: true,
  expiresAt: true,
  usedAt: true,
  revokedAt: true,
} satisfies Prisma.ApprovalLinkTokenSelect;

// The portal inbox: this company's requests on Shared tasks, about versions
// that were shared. The company comes from the actor, never from the request.
const inboxWhere = (workspaceId: string, clientId: string) => ({
  workspaceId,
  task: { clientId: requireId(clientId), visibility: "SHARED" as const },
  deliverable: { sharedAt: { not: null } },
});

const INBOX_APPROVAL = {
  id: true,
  taskId: true,
  status: true,
  requestedAt: true,
  decidedAt: true,
  note: true,
  supersededByVersion: true,
  requestedBy: { select: { user: { select: { name: true } } } },
  decidedBy: { select: { id: true, user: { select: { name: true } } } },
  deliverable: {
    select: {
      id: true,
      version: true,
      kind: true,
      url: true,
      fileName: true,
      size: true,
    },
  },
  task: {
    select: {
      number: true,
      title: true,
      dueDate: true,
      status: { select: { name: true, category: true, role: true } },
      project: { select: { name: true } },
      deliverables: {
        where: { sharedAt: { not: null } },
        select: { version: true, sharedAt: true },
      },
    },
  },
} satisfies Prisma.ApprovalSelect;

type InboxRow = Prisma.ApprovalGetPayload<{ select: typeof INBOX_APPROVAL }>;

function asInbox(row: InboxRow, awaiting: boolean): InboxApproval {
  const { deliverables, ...task } = row.task;
  return {
    id: row.id,
    status: row.status,
    requestedAt: row.requestedAt,
    decidedAt: row.decidedAt,
    note: row.note,
    supersededByVersion: row.supersededByVersion,
    replacedAt:
      row.supersededByVersion === null
        ? null
        : (deliverables.find((d) => d.version === row.supersededByVersion)
            ?.sharedAt ?? null),
    requestedBy: { name: row.requestedBy.user.name },
    decidedBy: row.decidedBy && {
      membershipId: row.decidedBy.id,
      name: row.decidedBy.user.name,
    },
    deliverable: row.deliverable,
    task: { ...task, awaiting },
  };
}

/** When a decided or replaced request was settled, for ordering. */
const inboxMoment = (row: InboxApproval): number =>
  (row.decidedAt ?? row.replacedAt ?? row.requestedAt).getTime();

const COMMENT = {
  id: true,
  body: true,
  visibility: true,
  viaLink: true,
  createdAt: true,
  author: { select: PERSON },
  mentions: { select: { membership: { select: PERSON } } },
} satisfies Prisma.CommentSelect;

const TASK_ROW = {
  id: true,
  number: true,
  version: true,
  title: true,
  description: true,
  clientId: true,
  projectId: true,
  ownerId: true,
  assignedById: true,
  statusId: true,
  priority: true,
  visibility: true,
  startDate: true,
  dueDate: true,
} satisfies Prisma.TaskSelect;

const SAVED_VIEW_OWNER = {
  owner: { select: { user: { select: { name: true } } } },
} satisfies Prisma.SavedViewInclude;

/** A saved view row as the data layer returns it: the owner's name flattened. */
function savedViewRecord(
  row: Prisma.SavedViewGetPayload<{ include: typeof SAVED_VIEW_OWNER }>,
): SavedViewRecord {
  const { owner, ...rest } = row;
  return { ...rest, ownerName: owner.user.name };
}

const TASK_LINE = {
  number: true,
  title: true,
  priority: true,
  dueDate: true,
  version: true,
  approvalState: true,
  tags: {
    select: { tag: { select: { name: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
  deliverables: { select: { id: true }, take: 1 },
  ownerId: true,
  owner: { select: { user: { select: { name: true, email: true } } } },
  assignedBy: { select: { user: { select: { name: true, email: true } } } },
  status: { select: { id: true, name: true, category: true } },
  client: { select: { name: true } },
  project: { select: { name: true } },
} satisfies Prisma.TaskSelect;

const ACTIVITY = {
  id: true,
  entityType: true,
  entityId: true,
  actorId: true,
  source: true,
  field: true,
  oldValue: true,
  newValue: true,
  createdAt: true,
} satisfies Prisma.ActivityEntrySelect;

const asTaskPerson = ({
  id,
  deactivatedAt,
  user,
}: {
  id: string;
  deactivatedAt: Date | null;
  user: { name: string | null; email: string };
}): TaskPerson => ({ membershipId: id, deactivatedAt, ...user });

const asTask = ({
  owner,
  assignedBy,
  client,
  watchers,
  tags,
  ...task
}: Prisma.TaskGetPayload<{ select: typeof TASK }>): TaskRecord => ({
  ...task,
  watchers: watchers.map(({ membership }) => asTaskPerson(membership)),
  tags: tags.map(({ tag }) => tag),
  owner: asTaskPerson(owner),
  assignedBy: asTaskPerson(assignedBy),
  client: client && {
    id: client.id,
    name: client.name,
    managerIds: client.managers.map((manager) => manager.membershipId),
  },
});

const asComment = ({
  author,
  mentions,
  ...comment
}: Prisma.CommentGetPayload<{ select: typeof COMMENT }>): CommentRecord => ({
  ...comment,
  author: asTaskPerson(author),
  authorRole: author.role,
  mentions: mentions.map(({ membership }) => asTaskPerson(membership)),
});

const BY_NAME: [{ name: "asc" }, { id: "asc" }] = [
  { name: "asc" },
  { id: "asc" },
];

const asClient = ({
  managers,
  ...client
}: Prisma.ClientCompanyGetPayload<{ select: typeof CLIENT }>): ClientRecord => ({
  ...client,
  managers: managers.map(({ membershipId, membership }) => ({
    membershipId,
    role: membership.role,
    deactivatedAt: membership.deactivatedAt,
    ...membership.user,
  })),
});

const asProject = ({
  client: { managers, ...client },
  ...project
}: Prisma.ProjectGetPayload<{ select: typeof PROJECT }>): ProjectRecord => ({
  ...project,
  client: {
    ...client,
    managerIds: managers.map((manager) => manager.membershipId),
  },
});

// Postgres text cannot hold NUL, so such a string can never name a record.
function isUsableId(id: unknown): id is string {
  return typeof id === "string" && id !== "" && !id.includes("\0");
}

// Prisma drops `undefined` from a filter, which would silently widen the query.
function requireId(id: unknown): string {
  if (!isUsableId(id)) throw new NotFoundError();
  return id;
}

function requireIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) throw new TypeError("An array of ids is needed.");
  return Array.from(ids, requireId);
}

type UserConditions = Pick<
  TaskFilter,
  | "inClients"
  | "inProjects"
  | "inOwners"
  | "inAssignedBy"
  | "inStatuses"
  | "inPriorities"
  | "inApprovalStates"
  | "inTags"
  | "statusChangedFrom"
  | "statusChangedBefore"
  | "updatedBefore"
  | "inGroup"
  | "inNumbers"
>;

const GROUP_COLUMN = {
  client: "clientId",
  project: "projectId",
  assignee: "ownerId",
  status: "statusId",
} as const;

const hasUserConditions = (user: UserConditions) =>
  Object.values(user).some((value) => value !== undefined);

// The dashboard's user filters, one entry each for AND. A date that is not a
// date is refused rather than dropped, which would widen the query.
function userConditions(user: UserConditions): Prisma.TaskWhereInput[] {
  const and: Prisma.TaskWhereInput[] = [];
  const time = (value: Date) => {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      throw new TypeError("Not a time.");
    }
    return value;
  };
  if (user.inClients !== undefined) {
    and.push({ clientId: { in: requireIds(user.inClients) } });
  }
  if (user.inProjects !== undefined) {
    and.push({ projectId: { in: requireIds(user.inProjects) } });
  }
  if (user.inOwners !== undefined) {
    and.push({ ownerId: { in: requireIds(user.inOwners) } });
  }
  if (user.inAssignedBy !== undefined) {
    and.push({ assignedById: { in: requireIds(user.inAssignedBy) } });
  }
  if (user.inStatuses !== undefined) {
    and.push({ statusId: { in: requireIds(user.inStatuses) } });
  }
  if (user.inPriorities !== undefined) {
    and.push({ priority: { in: user.inPriorities } });
  }
  if (user.inApprovalStates !== undefined) {
    and.push({ approvalState: { in: user.inApprovalStates } });
  }
  if (user.inTags !== undefined) {
    and.push({ tags: { some: { tagId: { in: requireIds(user.inTags) } } } });
  }
  if (user.inGroup !== undefined) {
    const { by, key } = user.inGroup;
    if (!Object.hasOwn(GROUP_COLUMN, by)) throw new TypeError("Not a grouping.");
    const column = GROUP_COLUMN[by];
    and.push({ [column]: key === null ? null : requireId(key) });
  }
  if (user.inNumbers !== undefined) {
    if (
      !Array.isArray(user.inNumbers) ||
      !user.inNumbers.every((number) => isTaskNumber(number))
    ) {
      throw new TypeError("Task numbers are needed.");
    }
    and.push({ number: { in: [...user.inNumbers] } });
  }
  if (user.statusChangedFrom !== undefined) {
    and.push({ statusChangedAt: { gte: time(user.statusChangedFrom) } });
  }
  if (user.statusChangedBefore !== undefined) {
    and.push({ statusChangedAt: { lt: time(user.statusChangedBefore) } });
  }
  if (user.updatedBefore !== undefined) {
    and.push({ updatedAt: { lt: time(user.updatedBefore) } });
  }
  return and;
}

// Prisma would drop an undefined, and refuses what is not an int4.
const isTaskNumber = (number: number) =>
  Number.isInteger(number) && number >= 1 && number <= 2_147_483_647;

function requireName(name: unknown): string {
  if (!isUsableId(name)) throw new TypeError("A name is needed.");
  return name;
}

function hasCode(error: unknown, ...codes: string[]): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    codes.includes(error.code)
  );
}

async function orNotFound<T>(query: PromiseLike<T | null>): Promise<T> {
  try {
    const result = await query;
    if (result === null) throw new NotFoundError();
    return result;
  } catch (error) {
    if (hasCode(error, "P2025")) throw new NotFoundError();
    throw error;
  }
}

// Unique and foreign key violations would reveal which users exist elsewhere.
async function orNotAdded<T>(query: PromiseLike<T>): Promise<T> {
  try {
    return await query;
  } catch (error) {
    if (hasCode(error, "P2002", "P2003")) throw new MemberNotAddedError();
    throw error;
  }
}

// For named records. A foreign key violation means that what was pointed at is
// not in this workspace.
async function orRefused<T>(query: PromiseLike<T>): Promise<T> {
  try {
    return await query;
  } catch (error) {
    if (hasCode(error, "P2002")) throw new NameTakenError();
    if (hasCode(error, "P2003", "P2025")) throw new NotFoundError();
    throw error;
  }
}

function scopedData(db: Delegates, workspaceId: string): ScopedData {
  // Fields are picked one by one, and workspaceId always comes last.
  const newRow = ({ userId, role, clientId }: NewMember) => ({
    userId: requireId(userId),
    role,
    clientId: clientId == null ? null : requireId(clientId),
    workspaceId,
  });

  // For a conditional write that matched nothing: null if the invitation is
  // here (so it was accepted), NotFoundError if it is not.
  async function unlessAccepted<T>(id: string, written: T | undefined) {
    if (written !== undefined) return written;
    await orNotFound(db.invitation.findUnique({ where: { id, workspaceId } }));
    return null;
  }

  // `filter` is built here, never taken from a caller.
  async function clientsWhere(filter: Prisma.ClientCompanyWhereInput) {
    const rows = await db.clientCompany.findMany({
      where: { AND: [filter], workspaceId },
      select: CLIENT,
      orderBy: BY_NAME,
    });
    return rows.map(asClient);
  }

  async function getClient(id: string) {
    return asClient(
      await orNotFound(
        db.clientCompany.findUnique({
          where: { id: requireId(id), workspaceId },
          select: CLIENT,
        }),
      ),
    );
  }

  async function projectsWhere(filter: Prisma.ProjectWhereInput) {
    const rows = await db.project.findMany({
      where: { AND: [filter], workspaceId },
      select: PROJECT,
      orderBy: BY_NAME,
    });
    return rows.map(asProject);
  }

  async function getProject(id: string) {
    return asProject(
      await orNotFound(
        db.project.findUnique({
          where: { id: requireId(id), workspaceId },
          select: PROJECT,
        }),
      ),
    );
  }

  // Writing the row locks it, and returns it as the last writer left it.
  const lockWorkspace = () =>
    orNotFound(
      db.workspace.update({
        where: { id: workspaceId },
        data: { updatedAt: new Date() },
        select: { lastTaskNumber: true },
      }),
    );

  async function reserveNumbers(count: number) {
    if (!Number.isInteger(count) || count < 1) {
      throw new TypeError("Not a count.");
    }
    const { lastTaskNumber } = await lockWorkspace();
    await db.workspace.update({
      where: { id: workspaceId },
      data: { lastTaskNumber: lastTaskNumber + count },
      select: { id: true },
    });
    return lastTaskNumber + 1;
  }

  // Fields are picked one by one, and workspaceId comes last.
  function taskData(task: NewTask) {
    const optional = (id: string | null) =>
      id === null ? null : requireId(id);
    return {
      number: task.number,
      title: requireName(task.title),
      description: task.description,
      clientId: optional(task.clientId),
      projectId: optional(task.projectId),
      ownerId: requireId(task.ownerId),
      assignedById: requireId(task.assignedById),
      statusId: requireId(task.statusId),
      priority: task.priority,
      visibility: task.visibility,
      startDate: task.startDate,
      dueDate: task.dueDate,
      workspaceId,
    };
  }

  // Older than the comment given, in the thread's own order.
  async function commentsWhere(
    taskId: string,
    { sharedOnly, beforeId }: CommentFilter,
  ): Promise<Prisma.CommentWhereInput & { workspaceId: string }> {
    const where = {
      workspaceId,
      taskId: requireId(taskId),
      ...(sharedOnly !== false && { visibility: "SHARED" as const }),
    };
    if (beforeId === undefined) return where;
    const { sequence } = await orNotFound(
      db.comment.findFirst({
        where: { ...where, id: requireId(beforeId) },
        select: { sequence: true },
      }),
    );
    return { ...where, sequence: { lt: sequence } };
  }

  async function activityWhere(
    entityType: string,
    entityId: string,
    { beforeId, without, fold }: ActivityPage,
  ) {
    const entity = {
      workspaceId,
      entityType: requireName(entityType),
      entityId: requireId(entityId),
    };
    const and: Prisma.ActivityEntryWhereInput[] = [];
    if (without) and.push({ field: { notIn: without } });
    if (fold) {
      and.push({
        NOT: { AND: [{ createdAt: fold.at }, { field: { not: fold.keep } }] },
      });
    }
    if (beforeId !== undefined) {
      const { createdAt, sequence } = await orNotFound(
        db.activityEntry.findFirst({
          where: { ...entity, id: requireId(beforeId) },
          select: { createdAt: true, sequence: true },
        }),
      );
      and.push({
        OR: [
          { createdAt: { lt: createdAt } },
          { createdAt, sequence: { lt: sequence } },
        ],
      });
    }
    return { ...entity, AND: and };
  }

  const taskWhere = ({
    ownerId,
    notOwnerId,
    assignedById,
    statusRole,
    clientIds,
    involving,
    due,
    categories,
    notCategories,
    ...user
  }: TaskFilter) => ({
    workspaceId,
    // Under AND, so that no field here can collide with `involving`'s OR or
    // with a base field of the same column.
    ...(hasUserConditions(user) && { AND: userConditions(user) }),
    ...(due !== undefined && {
      dueDate: {
        ...(due.from !== undefined && { gte: due.from }),
        // An open range still excludes undated tasks.
        ...(due.to !== undefined ? { lte: due.to } : { not: null }),
      },
    }),
    ...((categories !== undefined ||
      notCategories !== undefined ||
      statusRole !== undefined) && {
      status: {
        ...((categories !== undefined || notCategories !== undefined) && {
          category: {
            ...(categories !== undefined && { in: categories }),
            ...(notCategories !== undefined && { notIn: notCategories }),
          },
        }),
        ...(statusRole !== undefined && { role: statusRole }),
      },
    }),
    ...(involving !== undefined && {
      OR: [
        { ownerId: requireId(involving) },
        { watchers: { some: { membershipId: requireId(involving) } } },
      ],
    }),
    ...((ownerId !== undefined || notOwnerId !== undefined) && {
      ownerId: {
        ...(ownerId !== undefined && { equals: requireId(ownerId) }),
        ...(notOwnerId !== undefined && { not: requireId(notOwnerId) }),
      },
    }),
    ...(assignedById !== undefined && {
      assignedById: requireId(assignedById),
    }),
    ...(clientIds !== undefined && {
      clientId: { in: requireIds(clientIds) },
    }),
  });

  return {
    workspace: {
      get: () =>
        orNotFound(db.workspace.findUnique({ where: { id: workspaceId } })),
      update: ({ name, postApprovalStatusId }) =>
        orNotFound(
          db.workspace.update({
            where: { id: workspaceId },
            data: {
              name,
              postApprovalStatusId:
                postApprovalStatusId === undefined ||
                postApprovalStatusId === null
                  ? postApprovalStatusId
                  : requireId(postApprovalStatusId),
            },
          }),
        ),
    },
    members: {
      async list(filter = {}) {
        if (Object.hasOwn(filter, "userId")) requireId(filter.userId);
        return db.membership.findMany({
          where: { AND: [filter], workspaceId },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        });
      },
      async get(id) {
        return orNotFound(
          db.membership.findUnique({
            where: { id: requireId(id), workspaceId },
          }),
        );
      },
      async create(member) {
        return orNotAdded(db.membership.create({ data: newRow(member) }));
      },
      async createMany(members) {
        // Not `members.map`: that would let the argument supply its own rows.
        if (!Array.isArray(members)) {
          throw new TypeError("createMany needs an array of members.");
        }
        const { count } = await orNotAdded(
          db.membership.createMany({ data: Array.from(members, newRow) }),
        );
        return count;
      },
      async update(id, { role, deactivatedAt }) {
        return orNotFound(
          db.membership.update({
            where: { id: requireId(id), workspaceId },
            data: { role, deactivatedAt, workspaceId },
          }),
        );
      },
      async delete(id) {
        await orNotFound(
          db.membership.delete({ where: { id: requireId(id), workspaceId } }),
        );
      },
      async hold(id) {
        const where = { id: requireId(id), workspaceId };
        const found = await db.membership.findUnique({ where });
        if (!found) return null;
        // Its own timestamp again: a lock, not a change.
        const [held] = await db.membership.updateManyAndReturn({
          where,
          data: { updatedAt: found.updatedAt },
        });
        return held ?? null;
      },
      async people() {
        const rows = await db.membership.findMany({
          where: { workspaceId },
          select: PERSON,
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        });
        return rows.map(asPerson);
      },
      async findByEmail(email) {
        if (!isUsableId(email)) return null;
        const row = await db.membership.findFirst({
          where: { workspaceId, user: { is: { email } } },
          select: { ...PERSON, clientId: true },
        });
        return row && { ...asPerson(row), clientId: row.clientId };
      },
      async clientUsers(clientId) {
        const rows = await db.membership.findMany({
          where: { workspaceId, role: "CLIENT", clientId: requireId(clientId) },
          select: { id: true, createdAt: true, deactivatedAt: true, user: PERSON.user },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        });
        return rows.map(({ user, ...membership }) => ({ ...membership, ...user }));
      },
      async requestRecipients(clientId) {
        const rows = await db.membership.findMany({
          where: { workspaceId, role: "CLIENT", clientId: requireId(clientId) },
          select: {
            id: true,
            userId: true,
            deactivatedAt: true,
            // Read here only to answer yes or no; the number never leaves.
            user: {
              select: {
                name: true,
                email: true,
                phone: true,
                whatsappOptInAt: true,
                whatsappOptOutAt: true,
              },
            },
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        });
        return rows.map(({ user, ...membership }) => ({
          ...membership,
          name: user.name,
          email: user.email,
          whatsapp: mayWhatsApp(user),
        }));
      },
      async contacts(ids) {
        if (ids.length === 0) return [];
        const rows = await db.membership.findMany({
          where: { workspaceId, id: { in: ids.map(requireId) } },
          select: {
            id: true,
            userId: true,
            deactivatedAt: true,
            user: {
              select: {
                name: true,
                email: true,
                phone: true,
                whatsappOptInAt: true,
                whatsappOptOutAt: true,
              },
            },
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        });
        return rows.map(({ user, ...membership }) => ({
          ...membership,
          name: user.name,
          email: user.email,
          whatsapp: mayWhatsApp(user),
        }));
      },
    },
    invitations: {
      async list() {
        return db.invitation.findMany({
          where: { workspaceId },
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        });
      },
      async listPendingForClient(clientId) {
        return db.invitation.findMany({
          where: { workspaceId, clientId: requireId(clientId), acceptedAt: null },
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        });
      },
      async get(id) {
        return orNotFound(
          db.invitation.findUnique({
            where: { id: requireId(id), workspaceId },
          }),
        );
      },
      async findByEmail(email) {
        if (!isUsableId(email)) return null;
        return db.invitation.findFirst({ where: { workspaceId, email } });
      },
      async create({ email, role, clientId, invitedById, tokenHash, expires }) {
        try {
          return await db.invitation.create({
            data: {
              email,
              role,
              clientId: clientId == null ? null : requireId(clientId),
              invitedById: requireId(invitedById),
              tokenHash,
              expires,
              workspaceId,
            },
          });
        } catch (error) {
          if (hasCode(error, "P2002")) throw new InvitationExistsError();
          // An inviter who is not a member of this workspace.
          if (hasCode(error, "P2003")) throw new NotFoundError();
          throw error;
        }
      },
      async renew(id, { invitedById, tokenHash, expires }) {
        const [renewed] = await db.invitation.updateManyAndReturn({
          where: { id: requireId(id), workspaceId, acceptedAt: null },
          data: {
            invitedById: requireId(invitedById),
            tokenHash,
            expires,
            emailFailed: false,
          },
        });
        return unlessAccepted(id, renewed);
      },
      async setEmailFailed(id, emailFailed) {
        await db.invitation.updateMany({
          where: { id: requireId(id), workspaceId },
          data: { emailFailed },
        });
      },
      async cancel(id) {
        const { count } = await db.invitation.deleteMany({
          where: { id: requireId(id), workspaceId, acceptedAt: null },
        });
        const done = await unlessAccepted(id, count > 0 || undefined);
        return done ? "cancelled" : "accepted";
      },
      async delete(id) {
        await orNotFound(
          db.invitation.delete({ where: { id: requireId(id), workspaceId } }),
        );
      },
    },
    clients: {
      list: () => clientsWhere({}),
      async listManagedBy(membershipId) {
        const id = requireId(membershipId);
        return clientsWhere({ managers: { some: { membershipId: id } } });
      },
      async listWithTasksOwnedBy(membershipId) {
        const ownerId = requireId(membershipId);
        return clientsWhere({ tasks: { some: { ownerId } } });
      },
      get: getClient,
      async holdManager(id, membershipId) {
        const clientId = requireId(id);
        const member = requireId(membershipId);
        const { count } = await db.clientManager.updateMany({
          where: { clientId, membershipId: member, workspaceId },
          data: { membershipId: member },
        });
        return count > 0;
      },
      async holdManagedBy(membershipId) {
        const member = requireId(membershipId);
        await db.clientManager.updateMany({
          where: { membershipId: member, workspaceId },
          data: { membershipId: member },
        });
      },
      async findByName(name) {
        if (!isUsableId(name)) return null;
        const [found] = await clientsWhere({ name: { equals: name } });
        return found ?? null;
      },
      // Written, then read: the guard allows only scalar writes.
      async create(name) {
        const { id } = await orRefused(
          db.clientCompany.create({
            data: { name: requireName(name), workspaceId },
            select: { id: true },
          }),
        );
        return getClient(id);
      },
      async rename(id, name) {
        await orRefused(
          db.clientCompany.update({
            where: { id: requireId(id), workspaceId },
            data: { name: requireName(name) },
            select: { id: true },
          }),
        );
        return getClient(id);
      },
      async addManagers(id, membershipIds) {
        const ids = requireIds(membershipIds);
        // Read first, so that an empty list answers the same way.
        const { id: clientId } = await getClient(id);
        await orRefused(
          db.clientManager.createMany({
            data: ids.map((membershipId) => ({
              clientId,
              membershipId,
              workspaceId,
            })),
            skipDuplicates: true,
          }),
        );
      },
      async removeManagers(id, membershipIds) {
        const ids = requireIds(membershipIds);
        const { id: clientId } = await getClient(id);
        await db.clientManager.deleteMany({
          where: { clientId, membershipId: { in: ids }, workspaceId },
        });
      },
    },
    projects: {
      list: () => projectsWhere({}),
      async listManagedBy(membershipId) {
        const id = requireId(membershipId);
        return projectsWhere({
          client: { is: { managers: { some: { membershipId: id } } } },
        });
      },
      async listWithTasksOwnedBy(membershipId) {
        const ownerId = requireId(membershipId);
        return projectsWhere({ tasks: { some: { ownerId } } });
      },
      async listForClient(clientId) {
        return projectsWhere({ clientId: requireId(clientId) });
      },
      get: getProject,
      async findByName(clientId, name) {
        const id = requireId(clientId);
        if (!isUsableId(name)) return null;
        const [found] = await projectsWhere({
          clientId: id,
          name: { equals: name },
        });
        return found ?? null;
      },
      async create(clientId, name) {
        const { id } = await orRefused(
          db.project.create({
            data: {
              clientId: requireId(clientId),
              name: requireName(name),
              workspaceId,
            },
            select: { id: true },
          }),
        );
        return getProject(id);
      },
    },
    statuses: {
      list: () =>
        db.taskStatus.findMany({
          where: { workspaceId },
          select: STATUS,
          orderBy: [{ position: "asc" }, { id: "asc" }],
        }),
      async createMany(statuses) {
        await db.taskStatus.createMany({
          data: statuses.map(({ name, category, role, position }) => ({
            name: requireName(name),
            category,
            role: role ?? null,
            position,
            workspaceId,
          })),
          skipDuplicates: true,
        });
      },
      async create({ name, category, role, position }) {
        await orRefused(
          db.taskStatus.create({
            data: {
              name: requireName(name),
              category,
              role: role ?? null,
              position,
              workspaceId,
            },
            select: { id: true },
          }),
        );
      },
      async rename(id, name) {
        await orRefused(
          db.taskStatus.update({
            where: { id: requireId(id), workspaceId },
            data: { name: requireName(name) },
            select: { id: true },
          }),
        );
      },
      async place(id, position) {
        await orRefused(
          db.taskStatus.update({
            where: { id: requireId(id), workspaceId },
            data: { position },
            select: { id: true },
          }),
        );
      },
      async remove(id) {
        await orRefused(
          db.taskStatus.delete({
            where: { id: requireId(id), workspaceId },
            select: { id: true },
          }),
        );
      },
      async taskCounts() {
        const rows = await db.task.groupBy({
          by: ["statusId"],
          where: { workspaceId },
          _count: { _all: true },
        });
        return rows.map((row) => ({
          statusId: row.statusId,
          count: row._count._all,
        }));
      },
    },
    tasks: {
      async withStatus(statusId) {
        return db.task.findMany({
          where: { workspaceId, statusId: requireId(statusId) },
          select: { id: true, version: true },
          orderBy: { number: "asc" },
        });
      },
      async moveStatus(from, version, to) {
        if (!Number.isInteger(version)) throw new TypeError("Not a version.");
        await orRefused(
          db.task.updateMany({
            where: { workspaceId, statusId: requireId(from), version },
            data: { statusId: requireId(to), version: version + 1 },
          }),
        );
      },
      async reserveNumbers(count) {
        return reserveNumbers(count);
      },
      async createMany(tasks) {
        return orRefused(
          db.task.createManyAndReturn({
            data: tasks.map(taskData),
            select: { id: true, number: true },
          }),
        );
      },
      async findByNumber(number) {
        if (!isTaskNumber(number)) return null;
        const row = await db.task.findFirst({
          where: { workspaceId, number },
          select: TASK,
        });
        return row && asTask(row);
      },
      async findSharedOf(clientId, number) {
        if (!isTaskNumber(number)) return null;
        const row = await db.task.findFirst({
          where: {
            workspaceId,
            number,
            clientId: requireId(clientId),
            visibility: "SHARED",
          },
          select: TASK,
        });
        return row && asTask(row);
      },
      async listSharedOf(clientId) {
        return db.task.findMany({
          where: {
            workspaceId,
            clientId: requireId(clientId),
            visibility: "SHARED",
          },
          select: {
            number: true,
            title: true,
            dueDate: true,
            status: { select: { name: true, category: true, role: true } },
            project: { select: { id: true, name: true } },
            approvals: {
              where: { status: "PENDING" },
              select: { id: true },
              take: 1,
            },
          },
        }).then((rows) =>
          rows.map(({ approvals, ...row }) => ({
            ...row,
            awaiting: approvals.length > 0,
          })),
        );
      },
      async homeOf(clientId) {
        const rows = await db.task.findMany({
          where: {
            workspaceId,
            clientId: requireId(clientId),
            visibility: "SHARED",
          },
          select: {
            id: true,
            number: true,
            title: true,
            dueDate: true,
            createdAt: true,
            status: { select: { name: true, category: true, role: true } },
            project: { select: { id: true, name: true } },
            approvals: {
              where: { status: "PENDING" },
              select: { id: true },
              take: 1,
            },
          },
        });
        const entries = await db.activityEntry.findMany({
          where: {
            workspaceId,
            entityType: "task",
            entityId: { in: rows.map((row) => row.id) },
            OR: [
              { field: "status" },
              { field: "visibility", newValue: "SHARED" },
            ],
          },
          select: { entityId: true, field: true, createdAt: true },
        });
        const latest = new Map<string, Date>();
        for (const { entityId, field, createdAt } of entries) {
          const key = `${field}:${entityId}`;
          const seen = latest.get(key);
          if (!seen || seen < createdAt) latest.set(key, createdAt);
        }
        return rows.map(({ id, approvals, createdAt, ...row }) => ({
          ...row,
          awaiting: approvals.length > 0,
          sharedAt: latest.get(`visibility:${id}`) ?? createdAt,
          statusChangedAt: latest.get(`status:${id}`) ?? createdAt,
        }));
      },
      async find(number) {
        if (!isTaskNumber(number)) return null;
        return db.task.findFirst({
          where: { workspaceId, number },
          select: TASK_ROW,
        });
      },
      async count(filter) {
        return db.task.count({ where: taskWhere(filter) });
      },
      async groupCounts(filter, by) {
        const where = taskWhere(filter);
        const ids = (keys: (string | null)[]) =>
          keys.filter((key): key is string => key !== null);
        const named = (
          key: string | null,
          count: number,
          label: { name: string; sub?: string | null; position?: number } | undefined,
        ): GroupCount[] =>
          key === null
            ? [{ key, name: "", sub: null, position: 0, count }]
            : label
              ? [
                  {
                    key,
                    name: label.name,
                    sub: label.sub ?? null,
                    position: label.position ?? 0,
                    count,
                  },
                ]
              : [];
        switch (by) {
          case "client": {
            const rows = await db.task.groupBy({
              by: ["clientId"],
              where,
              _count: { _all: true },
            });
            const found = await db.clientCompany.findMany({
              where: { workspaceId, id: { in: ids(rows.map((r) => r.clientId)) } },
              select: { id: true, name: true },
            });
            const label = new Map(found.map((row) => [row.id, row]));
            return rows.flatMap((row) =>
              named(row.clientId, row._count._all, label.get(row.clientId ?? "")),
            );
          }
          case "project": {
            const rows = await db.task.groupBy({
              by: ["projectId"],
              where,
              _count: { _all: true },
            });
            const found = await db.project.findMany({
              where: { workspaceId, id: { in: ids(rows.map((r) => r.projectId)) } },
              select: { id: true, name: true, client: { select: { name: true } } },
            });
            const label = new Map(
              found.map((row) => [
                row.id,
                { name: row.name, sub: row.client.name },
              ]),
            );
            return rows.flatMap((row) =>
              named(row.projectId, row._count._all, label.get(row.projectId ?? "")),
            );
          }
          case "assignee": {
            const rows = await db.task.groupBy({
              by: ["ownerId"],
              where,
              _count: { _all: true },
            });
            const found = await db.membership.findMany({
              where: { workspaceId, id: { in: ids(rows.map((r) => r.ownerId)) } },
              select: { id: true, user: { select: { name: true, email: true } } },
            });
            const label = new Map(
              found.map((row) => [
                row.id,
                { name: row.user.name?.trim() || row.user.email },
              ]),
            );
            return rows.flatMap((row) =>
              named(row.ownerId, row._count._all, label.get(row.ownerId)),
            );
          }
          case "status": {
            const rows = await db.task.groupBy({
              by: ["statusId"],
              where,
              _count: { _all: true },
            });
            const found = await db.taskStatus.findMany({
              where: { workspaceId, id: { in: ids(rows.map((r) => r.statusId)) } },
              select: { id: true, name: true, position: true },
            });
            const label = new Map(found.map((row) => [row.id, row]));
            return rows.flatMap((row) =>
              named(row.statusId, row._count._all, label.get(row.statusId)),
            );
          }
          default:
            throw new TypeError("Not a grouping.");
        }
      },
      async dueCounts(filter) {
        const rows = await db.task.groupBy({
          by: ["dueDate"],
          where: taskWhere(filter),
          _count: { _all: true },
        });
        return rows.flatMap((row) =>
          row.dueDate === null
            ? []
            : [{ day: row.dueDate, count: row._count._all }],
        );
      },
      async dueNumbers(filter, take) {
        if (!Number.isInteger(take) || take < 1) return [];
        const where = taskWhere(filter);
        const rows = await db.task.findMany({
          // Dated tasks only, whatever the filter says about due dates.
          where: { workspaceId, AND: [where, { dueDate: { not: null } }] },
          select: { number: true, dueDate: true },
          orderBy: [{ dueDate: "asc" }, { number: "asc" }],
          take,
        });
        return rows.flatMap(({ number, dueDate }) =>
          dueDate === null ? [] : [{ number, dueDate }],
        );
      },
      async peopleOf(filter) {
        const where = taskWhere(filter);
        const [owners, assigners] = await Promise.all([
          db.task.findMany({
            where,
            distinct: ["ownerId"],
            select: { ownerId: true },
          }),
          db.task.findMany({
            where,
            distinct: ["assignedById"],
            select: { assignedById: true },
          }),
        ]);
        return {
          owners: owners.map((row) => row.ownerId),
          assigners: assigners.map((row) => row.assignedById),
        };
      },
      async worst(filter, order, take) {
        if (!Number.isInteger(take) || take < 1 || take > 100) {
          throw new RangeError("Not a usable page size.");
        }
        const line = {
          number: true,
          title: true,
          dueDate: true,
          statusChangedAt: true,
          updatedAt: true,
          owner: { select: { user: { select: { name: true, email: true } } } },
          client: { select: { name: true } },
          project: { select: { name: true } },
        } satisfies Prisma.TaskSelect;
        const flat = ({
          owner,
          ...row
        }: {
          number: number;
          title: string;
          dueDate: Date | null;
          statusChangedAt: Date;
          updatedAt: Date;
          owner: { user: { name: string | null; email: string } };
          client: { name: string } | null;
          project: { name: string } | null;
        }) => ({ ...row, owner: owner.user });
        const where = taskWhere(filter);
        if (order === "approval-requested") {
          const requests = await db.approval.findMany({
            where: { workspaceId, status: "PENDING", task: where },
            select: { requestedAt: true, task: { select: line } },
            orderBy: [{ requestedAt: "asc" }, { task: { number: "asc" } }],
            take,
          });
          return requests.map(({ requestedAt, task }) => ({
            ...flat(task),
            requestedAt,
          }));
        }
        const rows = await db.task.findMany({
          where,
          select: line,
          orderBy: [
            order === "due"
              ? { dueDate: { sort: "asc", nulls: "last" } }
              : order === "status-changed"
                ? { statusChangedAt: "asc" }
                : { updatedAt: "asc" },
            { number: "asc" },
          ],
          take,
        });
        return rows.map((row) => ({ ...flat(row), requestedAt: null }));
      },
      async page(filter, { latestFirst, skip, take, watcherId }) {
        const direction = latestFirst ? "desc" : "asc";
        const rows = await db.task.findMany({
          where: taskWhere(filter),
          select: {
            ...TASK_LINE,
            watchers: {
              // No one has the empty id, so nothing is marked.
              where: {
                membershipId:
                  watcherId === undefined ? "" : requireId(watcherId),
              },
              select: { id: true },
            },
          },
          orderBy: [
            { dueDate: { sort: direction, nulls: "last" } },
            { number: direction },
          ],
          skip,
          take,
        });
        return rows.map(
          ({ owner, assignedBy, watchers, deliverables, tags, ...row }) => ({
            ...row,
            tags: tags.map(({ tag }) => tag.name),
            hasDeliverable: deliverables.length > 0,
            owner: owner.user,
            assignedBy: assignedBy.user,
            watching: watchers.length > 0,
          }),
        );
      },
      // Fields are picked one by one.
      async update(id, version, next) {
        if (!Number.isInteger(version)) return false;
        const { count } = await orRefused(
          db.task.updateMany({
            where: { id: requireId(id), workspaceId, version },
            data: {
              title: requireName(next.title),
              description: next.description,
              ownerId: requireId(next.ownerId),
              assignedById: requireId(next.assignedById),
              statusId: requireId(next.statusId),
              priority: next.priority,
              visibility: next.visibility,
              startDate: next.startDate,
              dueDate: next.dueDate,
              version: version + 1,
            },
          }),
        );
        return count > 0;
      },
      async isOwner(membershipId, { clientId, projectId } = {}) {
        const count = await db.task.count({
          where: {
            workspaceId,
            ownerId: requireId(membershipId),
            ...(clientId !== undefined && { clientId: requireId(clientId) }),
            ...(projectId !== undefined && { projectId: requireId(projectId) }),
          },
        });
        return count > 0;
      },
      async holdNumbering() {
        await lockWorkspace();
      },
      async nextNumber() {
        return reserveNumbers(1);
      },
      async create(task) {
        return orRefused(
          db.task.create({ data: taskData(task), select: { id: true } }),
        );
      },
    },
    savedViews: {
      async listOwn(ownerId, surface) {
        return (
          await db.savedView.findMany({
            where: { workspaceId, ownerId: requireId(ownerId), surface },
            include: SAVED_VIEW_OWNER,
            orderBy: [{ nameKey: "asc" }, { id: "asc" }],
          })
        ).map(savedViewRecord);
      },
      async listShared(exceptOwnerId, surface) {
        return (
          await db.savedView.findMany({
            where: {
              workspaceId,
              shared: true,
              surface,
              ownerId: { not: requireId(exceptOwnerId) },
            },
            include: SAVED_VIEW_OWNER,
            orderBy: [{ nameKey: "asc" }, { id: "asc" }],
            take: 200,
          })
        ).map(savedViewRecord);
      },
      async get(id) {
        const row = await db.savedView.findUnique({
          where: { workspaceId, id: requireId(id) },
          include: SAVED_VIEW_OWNER,
        });
        return row ? savedViewRecord(row) : null;
      },
      async countOwn(ownerId, surface) {
        return db.savedView.count({
          where: { workspaceId, ownerId: requireId(ownerId), surface },
        });
      },
      async create({ ownerId, surface, name, nameKey, query, shared }) {
        return savedViewRecord(
          await orRefused(
            db.savedView.create({
              data: {
                ownerId: requireId(ownerId),
                surface,
                name: requireName(name),
                nameKey: requireName(nameKey),
                query: String(query),
                shared: shared === true,
                workspaceId,
              },
              include: SAVED_VIEW_OWNER,
            }),
          ),
        );
      },
      async update(id, { name, nameKey, query, shared }) {
        return savedViewRecord(
          await orRefused(
            db.savedView.update({
              where: { workspaceId, id: requireId(id) },
              data: {
                name: name === undefined ? undefined : requireName(name),
                nameKey:
                  nameKey === undefined ? undefined : requireName(nameKey),
                query: query === undefined ? undefined : String(query),
                shared: shared === undefined ? undefined : shared === true,
                workspaceId,
              },
              include: SAVED_VIEW_OWNER,
            }),
          ),
        );
      },
      async delete(id) {
        const { count } = await db.savedView.deleteMany({
          where: { workspaceId, id: requireId(id) },
        });
        return count > 0;
      },
    },
    watchers: {
      async ids(taskId) {
        const rows = await db.taskWatcher.findMany({
          where: { workspaceId, taskId: requireId(taskId) },
          select: { membershipId: true },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        });
        return rows.map((row) => row.membershipId);
      },
      async add(taskId, membershipId) {
        const { count } = await orRefused(
          db.taskWatcher.createMany({
            data: [
              {
                taskId: requireId(taskId),
                membershipId: requireId(membershipId),
                workspaceId,
              },
            ],
            skipDuplicates: true,
          }),
        );
        return count > 0;
      },
      async remove(taskId, membershipId) {
        const { count } = await db.taskWatcher.deleteMany({
          where: {
            workspaceId,
            taskId: requireId(taskId),
            membershipId: requireId(membershipId),
          },
        });
        return count > 0;
      },
    },
    notifications: {
      async taskAccess(taskId) {
        return db.task.findFirst({
          where: { workspaceId, id: requireId(taskId) },
          select: { ownerId: true, clientId: true },
        });
      },
      async insertMany(rows, createdAt) {
        if (rows.length === 0) return [];
        // Only the rows this call stored come back: a duplicate is skipped, so
        // whoever sends from the result sends once per event.
        return orRefused(
          db.notification.createManyAndReturn({
            data: rows.map((row) => ({
              workspaceId,
              recipientId: requireId(row.recipientId),
              event: row.event,
              taskId: requireId(row.taskId),
              actorId: row.actorId === null ? null : requireId(row.actorId),
              dedupeKey: requireName(row.dedupeKey),
              inApp: row.inApp !== false,
              createdAt,
            })),
            select: { id: true, recipientId: true },
            skipDuplicates: true,
          }),
        );
      },
      async taskFacts(taskId) {
        const task = await db.task.findFirst({
          where: { workspaceId, id: requireId(taskId) },
          select: {
            number: true,
            title: true,
            dueDate: true,
            client: { select: { name: true } },
          },
        });
        if (!task) return null;
        return {
          number: task.number,
          title: task.title,
          dueDate: task.dueDate,
          clientName: task.client?.name ?? null,
        };
      },
      async overdueTasks(today, after, take) {
        const rows = await db.task.findMany({
          where: {
            workspaceId,
            number: { gt: after },
            dueDate: { lt: today },
            status: { category: { notIn: ["DONE", "PARKED"] } },
          },
          select: ESCALATION_TASK,
          orderBy: { number: "asc" },
          take,
        });
        return rows.map(escalationTaskOf);
      },
      async escalationTask(taskId) {
        const row = await db.task.findFirst({
          where: { workspaceId, id: requireId(taskId) },
          select: ESCALATION_TASK,
        });
        return row ? escalationTaskOf(row) : null;
      },
      async keyed(dedupeKeys) {
        if (dedupeKeys.length === 0) return [];
        return db.notification.findMany({
          where: { workspaceId, dedupeKey: { in: dedupeKeys.map(requireName) } },
          select: { recipientId: true, dedupeKey: true, createdAt: true },
        });
      },
      async list(recipientId, { skip, take }) {
        const rows = await db.notification.findMany({
          where: { workspaceId, recipientId: requireId(recipientId), inApp: true },
          select: NOTIFICATION_LINE,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip,
          take,
        });
        return notificationLines(db, workspaceId, rows);
      },
      async find(recipientId, id) {
        const row = await db.notification.findFirst({
          where: {
            workspaceId,
            recipientId: requireId(recipientId),
            id: requireId(id),
            inApp: true,
          },
          select: NOTIFICATION_LINE,
        });
        return row ? (await notificationLines(db, workspaceId, [row]))[0] : null;
      },
      async counts(recipientId, ceiling) {
        const where = {
          workspaceId,
          recipientId: requireId(recipientId),
          inApp: true,
        };
        const [unread, total] = await Promise.all([
          db.notification.findMany({
            where: { ...where, readAt: null },
            select: { id: true },
            take: ceiling,
          }),
          db.notification.count({ where }),
        ]);
        return { unread: unread.length, total };
      },
      async markRead(recipientId, id, now) {
        const where = {
          workspaceId,
          recipientId: requireId(recipientId),
          id: requireId(id),
          inApp: true,
        };
        // Already read stays as it was: the first reading is the one kept.
        await db.notification.updateMany({
          where: { ...where, readAt: null },
          data: { readAt: now },
        });
        return (await db.notification.count({ where })) > 0;
      },
      async markAllRead(recipientId, now) {
        const { count } = await db.notification.updateMany({
          where: {
            workspaceId,
            recipientId: requireId(recipientId),
            inApp: true,
            readAt: null,
          },
          data: { readAt: now },
        });
        return count;
      },
    },
    notificationPreferences: {
      async listFor(membershipIds) {
        if (membershipIds.length === 0) return [];
        return db.notificationPreference.findMany({
          where: {
            workspaceId,
            membershipId: { in: membershipIds.map(requireId) },
          },
          select: {
            membershipId: true,
            event: true,
            channel: true,
            enabled: true,
          },
        });
      },
      async replace(membershipId, rows) {
        const id = requireId(membershipId);
        await db.notificationPreference.deleteMany({
          where: { workspaceId, membershipId: id },
        });
        if (rows.length === 0) return;
        await orRefused(
          db.notificationPreference.createMany({
            data: rows.map(({ event, channel, enabled }) => ({
              workspaceId,
              membershipId: id,
              event,
              channel,
              enabled: enabled === true,
            })),
          }),
        );
      },
    },
    tags: {
      list: () =>
        db.tag.findMany({
          where: { workspaceId },
          select: { id: true, name: true },
          orderBy: BY_NAME,
        }),
      onTasksOf: (filter) =>
        db.tag.findMany({
          where: { workspaceId, tasks: { some: { task: taskWhere(filter) } } },
          select: { id: true, name: true },
          orderBy: BY_NAME,
        }),
      async onTask(taskId) {
        const links = await db.taskTag.findMany({
          where: { workspaceId, taskId: requireId(taskId) },
          select: { tagId: true },
        });
        if (links.length === 0) return [];
        return db.tag.findMany({
          where: { workspaceId, id: { in: links.map((link) => link.tagId) } },
          select: { id: true, name: true },
        });
      },
      async ensure(name) {
        const wanted = requireName(name);
        await db.tag.createMany({
          data: [{ name: wanted, workspaceId }],
          skipDuplicates: true,
        });
        return orNotFound(
          db.tag.findFirst({
            where: { workspaceId, name: { equals: wanted } },
            select: { id: true, name: true },
          }),
        );
      },
      async attach(taskId, tagId) {
        await orRefused(
          db.taskTag.createMany({
            data: [
              {
                taskId: requireId(taskId),
                tagId: requireId(tagId),
                workspaceId,
              },
            ],
            skipDuplicates: true,
          }),
        );
      },
      async detach(taskId, tagId) {
        await db.taskTag.deleteMany({
          where: {
            workspaceId,
            taskId: requireId(taskId),
            tagId: requireId(tagId),
          },
        });
      },
    },
    comments: {
      // Fields are picked one by one, and workspaceId comes last.
      async create({ taskId, authorId, body, visibility, mentionIds, viaLink }) {
        const mentioned = requireIds(mentionIds);
        const { id } = await orRefused(
          db.comment.create({
            data: {
              taskId: requireId(taskId),
              authorId: requireId(authorId),
              body: requireName(body),
              visibility,
              viaLink: viaLink === true,
              workspaceId,
            },
            select: { id: true },
          }),
        );
        if (mentioned.length > 0) {
          await orRefused(
            db.commentMention.createMany({
              data: mentioned.map((membershipId) => ({
                commentId: id,
                membershipId,
                workspaceId,
              })),
            }),
          );
        }
        return { id };
      },
      async get(id) {
        return asComment(
          await orNotFound(
            db.comment.findUnique({
              where: { id: requireId(id), workspaceId },
              select: COMMENT,
            }),
          ),
        );
      },
      async latest(taskId, filter, take) {
        const rows = await db.comment.findMany({
          where: await commentsWhere(taskId, filter),
          select: COMMENT,
          orderBy: { sequence: "desc" },
          take,
        });
        return rows.map(asComment);
      },
      async count(taskId, filter) {
        return db.comment.count({
          where: await commentsWhere(taskId, filter),
        });
      },
    },
    deliverables: {
      async onTask(taskId) {
        const row = await db.deliverable.findFirst({
          where: { workspaceId, taskId: requireId(taskId) },
          select: { ...DELIVERABLE_ROW, addedBy: { select: PERSON } },
          orderBy: { version: "desc" },
        });
        return row && { ...row, addedBy: asTaskPerson(row.addedBy) };
      },
      async versions(taskId, only) {
        const rows = await db.deliverable.findMany({
          where: {
            workspaceId,
            taskId: requireId(taskId),
            ...(only?.shared ? { sharedAt: { not: null } } : {}),
          },
          select: { ...DELIVERABLE_ROW, addedBy: { select: PERSON } },
          orderBy: { version: "desc" },
        });
        return rows.map((row) => ({
          ...row,
          addedBy: asTaskPerson(row.addedBy),
        }));
      },
      find: async (taskId) =>
        db.deliverable.findFirst({
          where: { workspaceId, taskId: requireId(taskId) },
          select: DELIVERABLE_ROW,
          orderBy: { version: "desc" },
        }),
      version: async (taskId, id) =>
        db.deliverable.findFirst({
          where: { workspaceId, taskId: requireId(taskId), id: requireId(id) },
          select: DELIVERABLE_ROW,
        }),
      async usesKey(storageKey) {
        const count = await db.deliverable.count({
          where: { workspaceId, storageKey: requireName(storageKey) },
        });
        return count > 0;
      },
      // Fields are picked one by one, and workspaceId comes last.
      async create(next) {
        const taskId = requireId(next.taskId);
        // Inside the transaction that holds the task: nobody else adds meanwhile.
        const latest = await db.deliverable.aggregate({
          where: { workspaceId, taskId },
          _max: { version: true },
        });
        return orRefused(
          db.deliverable.create({
            data: {
              taskId,
              version: (latest._max.version ?? 0) + 1,
              kind: next.kind,
              url: next.url,
              fileName: next.fileName,
              size: next.size,
              storageKey: next.storageKey,
              addedById: requireId(next.addedById),
              workspaceId,
            },
            select: { id: true, version: true },
          }),
        );
      },
      async remove(id) {
        await db.deliverable.deleteMany({
          where: { workspaceId, id: requireId(id) },
        });
      },
      async markShared(id) {
        await db.deliverable.updateMany({
          where: { workspaceId, id: requireId(id), sharedAt: null },
          data: { sharedAt: new Date() },
        });
      },
    },
    approvals: {
      async onTask(taskId) {
        const rows = await db.approval.findMany({
          where: { workspaceId, taskId: requireId(taskId) },
          select: APPROVAL,
          orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
        });
        return rows.map(({ requestedBy, decidedBy, ...row }) => ({
          ...row,
          requestedBy: asTaskPerson(requestedBy),
          decidedBy: decidedBy && {
            ...asTaskPerson(decidedBy),
            role: decidedBy.role,
          },
        }));
      },
      async pending(taskId) {
        return db.approval.findFirst({
          where: { workspaceId, taskId: requireId(taskId), status: "PENDING" },
          select: {
            id: true,
            taskId: true,
            deliverableId: true,
            requestedById: true,
            requestedAt: true,
            statusBeforeId: true,
          },
        });
      },
      async hasPending(taskId) {
        const count = await db.approval.count({
          where: { workspaceId, taskId: requireId(taskId), status: "PENDING" },
        });
        return count > 0;
      },
      async create(request) {
        return orRefused(
          db.approval.create({
            data: {
              taskId: requireId(request.taskId),
              deliverableId: requireId(request.deliverableId),
              requestedById: requireId(request.requestedById),
              statusBeforeId:
                request.statusBeforeId === null
                  ? null
                  : requireId(request.statusBeforeId),
              workspaceId,
            },
            select: { id: true },
          }),
        );
      },
      async withdraw(id) {
        const { count } = await db.approval.updateMany({
          where: { workspaceId, id: requireId(id), status: "PENDING" },
          data: { status: "SUPERSEDED" },
        });
        return count > 0;
      },
      async decide(id, { status, decidedById, note, via = "PORTAL" }) {
        if (via !== "PORTAL" && via !== "TOKEN") {
          throw new TypeError("Not a decision channel.");
        }
        const { count } = await db.approval.updateMany({
          where: { workspaceId, id: requireId(id), status: "PENDING" },
          data: {
            status,
            decidedById: requireId(decidedById),
            decidedAt: new Date(),
            decidedVia: via,
            note,
          },
        });
        return count > 0;
      },
      async reminderFacts(id) {
        return db.approval.findFirst({
          where: { workspaceId, id: requireId(id) },
          select: {
            id: true,
            status: true,
            requestedAt: true,
            requestedById: true,
            supersededByVersion: true,
            reminderHandledAt: true,
            task: {
              select: {
                id: true,
                number: true,
                title: true,
                visibility: true,
                clientId: true,
              },
            },
            deliverable: {
              select: { version: true, kind: true, url: true, fileName: true },
            },
          },
        });
      },
      async claimReminder(id, at) {
        if (!(at instanceof Date) || Number.isNaN(at.getTime())) {
          throw new TypeError("Not a time.");
        }
        const { count } = await db.approval.updateMany({
          where: {
            workspaceId,
            id: requireId(id),
            status: "PENDING",
            reminderHandledAt: null,
          },
          data: { reminderHandledAt: at },
        });
        return count > 0;
      },
      async find(id) {
        return db.approval.findFirst({
          where: { workspaceId, id: requireId(id) },
          select: { id: true, taskId: true, status: true, deliverableId: true },
        });
      },
      async waitingOf(clientId) {
        const rows = await db.approval.findMany({
          where: { ...inboxWhere(workspaceId, clientId), status: "PENDING" },
          select: INBOX_APPROVAL,
          orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
        });
        return rows.map((row) => asInbox(row, true));
      },
      async decidedOf(clientId, take) {
        const where = inboxWhere(workspaceId, clientId);
        const [decided, replaced, waiting] = await Promise.all([
          db.approval.findMany({
            where: {
              ...where,
              status: { in: ["APPROVED", "CHANGES_REQUESTED"] },
            },
            select: INBOX_APPROVAL,
            orderBy: [{ decidedAt: "desc" }, { id: "desc" }],
            take,
          }),
          db.approval.findMany({
            where: {
              ...where,
              status: "SUPERSEDED",
              supersededByVersion: { not: null },
            },
            select: INBOX_APPROVAL,
            orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
            take,
          }),
          db.approval.findMany({
            where: { ...where, status: "PENDING" },
            select: { taskId: true },
          }),
        ]);
        const waitingTasks = new Set(waiting.map((row) => row.taskId));
        return [...decided, ...replaced]
          .map((row) => asInbox(row, waitingTasks.has(row.taskId)))
          .sort(
            (a, b) =>
              inboxMoment(b) - inboxMoment(a) || (a.id < b.id ? 1 : -1),
          )
          .slice(0, take);
      },
      async inboxFind(clientId, id) {
        const row = await db.approval.findFirst({
          where: { ...inboxWhere(workspaceId, clientId), id: requireId(id) },
          select: INBOX_APPROVAL,
        });
        if (!row) return null;
        const waiting = await db.approval.count({
          where: {
            workspaceId,
            taskId: row.taskId,
            status: "PENDING",
          },
        });
        return asInbox(row, waiting > 0);
      },
    },
    approvalLinks: {
      // Fields are picked one by one, and workspaceId comes last.
      async create({ approvalId, membershipId, tokenHash, expiresAt }) {
        if (!(expiresAt instanceof Date) || Number.isNaN(expiresAt.getTime())) {
          throw new TypeError("Not an expiry.");
        }
        return orRefused(
          db.approvalLinkToken.create({
            data: {
              approvalId: requireId(approvalId),
              membershipId: requireId(membershipId),
              tokenHash: requireName(tokenHash),
              expiresAt,
              workspaceId,
            },
            select: { id: true },
          }),
        );
      },
      async hold(id) {
        const where = { id: requireId(id), workspaceId };
        // Its own approval id again: a lock, not a change.
        const found = await db.approvalLinkToken.findUnique({
          where,
          select: { approvalId: true },
        });
        if (!found) return null;
        const [held] = await db.approvalLinkToken.updateManyAndReturn({
          where,
          data: { approvalId: found.approvalId },
          select: APPROVAL_LINK,
        });
        return held ?? null;
      },
      async scope(approvalId, membershipId) {
        // One after the other: safe inside a transaction.
        const approval = await db.approval.findUnique({
          where: { id: requireId(approvalId), workspaceId },
          select: {
            status: true,
            decidedAt: true,
            deliverable: { select: { sharedAt: true } },
            task: {
              select: { number: true, clientId: true, visibility: true },
            },
          },
        });
        const recipient = await db.membership.findUnique({
          where: { id: requireId(membershipId), workspaceId },
          select: { role: true, clientId: true, deactivatedAt: true },
        });
        if (!approval || !recipient) return null;
        return {
          approval: {
            status: approval.status,
            decidedAt: approval.decidedAt,
            shared: approval.deliverable.sharedAt !== null,
          },
          task: approval.task,
          recipient,
        };
      },
      async view(approvalId, membershipId) {
        const approval = await db.approval.findUnique({
          where: { id: requireId(approvalId), workspaceId },
          select: {
            id: true,
            status: true,
            requestedAt: true,
            decidedAt: true,
            decidedVia: true,
            requestedBy: { select: { user: { select: { name: true } } } },
            decidedBy: {
              select: { id: true, role: true, user: { select: { name: true } } },
            },
            deliverable: {
              select: {
                id: true,
                version: true,
                kind: true,
                url: true,
                fileName: true,
                size: true,
                storageKey: true,
              },
            },
            task: {
              select: {
                number: true,
                title: true,
                dueDate: true,
                client: { select: { name: true } },
              },
            },
            workspace: { select: { name: true } },
          },
        });
        const recipient = await db.membership.findUnique({
          where: { id: requireId(membershipId), workspaceId },
          select: { user: { select: { name: true } } },
        });
        if (!approval || !recipient || !approval.task.client) return null;
        const { task, workspace, deliverable } = approval;
        return {
          workspaceName: workspace.name,
          company: task.client!.name,
          recipientName: recipient.user.name,
          approval: {
            id: approval.id,
            status: approval.status,
            requestedAt: approval.requestedAt,
            requestedByName: approval.requestedBy.user.name,
            decidedAt: approval.decidedAt,
            decidedVia: approval.decidedVia,
            decidedBy: approval.decidedBy && {
              membershipId: approval.decidedBy.id,
              name: approval.decidedBy.user.name,
              role: approval.decidedBy.role,
            },
          },
          task: {
            number: task.number,
            title: task.title,
            dueDate: task.dueDate,
          },
          deliverable,
        };
      },
      async revoke(approvalId) {
        const { count } = await db.approvalLinkToken.updateMany({
          where: { workspaceId, approvalId: requireId(approvalId), revokedAt: null },
          data: { revokedAt: new Date() },
        });
        return count;
      },
      async markUsed(id) {
        await db.approvalLinkToken.updateMany({
          where: { workspaceId, id: requireId(id), usedAt: null },
          data: { usedAt: new Date() },
        });
      },
    },
    approvalMessages: {
      async create(messages) {
        if (messages.length === 0) return;
        await orRefused(
          db.approvalMessage.createMany({
            data: messages.map((message) => ({
              approvalId: requireId(message.approvalId),
              membershipId: requireId(message.membershipId),
              channel: message.channel,
              kind: message.kind ?? "REQUEST",
              outboxId: message.outboxId,
              skippedReason: message.skippedReason,
              createdAt: message.createdAt,
              workspaceId,
            })),
          }),
        );
      },
      async listFor(approvalId, kinds) {
        const rows = await db.approvalMessage.findMany({
          where: {
            workspaceId,
            approvalId: requireId(approvalId),
            ...(kinds ? { kind: { in: [...kinds] } } : {}),
          },
          select: APPROVAL_MESSAGE,
        });
        return rows
          .map(asApprovalMessage)
          .sort(
            (a, b) =>
              a.recipient.createdAt.getTime() - b.recipient.createdAt.getTime() ||
              (a.membershipId < b.membershipId ? -1 : a.membershipId > b.membershipId ? 1 : 0) ||
              (a.channel === b.channel ? 0 : a.channel === "EMAIL" ? -1 : 1),
          );
      },
      async find(id) {
        const row = await db.approvalMessage.findUnique({
          where: { id: requireId(id), workspaceId },
          select: APPROVAL_MESSAGE,
        });
        return row && asApprovalMessage(row);
      },
      async markRetried(id, at) {
        await db.approvalMessage.updateMany({
          where: { workspaceId, id: requireId(id) },
          data: { retriedAt: at },
        });
      },
      async markLogged(id, from, to) {
        const { count } = await db.approvalMessage.updateMany({
          where: { workspaceId, id: requireId(id), loggedState: from },
          data: { loggedState: requireName(to) },
        });
        return count > 0;
      },
    },
    outbox: {
      async email({ to, subject, body }) {
        const { id } = await db.outboundEmail.create({
          data: {
            to: requireName(to),
            subject: String(subject),
            body: String(body),
            workspaceId,
          },
          select: { id: true },
        });
        return id;
      },
      async whatsapp({ userId, template, params }) {
        const { id } = await db.outboundWhatsApp.create({
          data: {
            userId: requireId(userId),
            template: requireName(template),
            params,
            workspaceId,
          },
          select: { id: true },
        });
        return id;
      },
      async job({ kind, dedupeKey, runAt, payload = {} }) {
        if (!(runAt instanceof Date) || Number.isNaN(runAt.getTime())) {
          throw new TypeError("Not a time.");
        }
        // ON CONFLICT DO NOTHING: a clash does not poison the transaction.
        const { count } = await db.scheduledJob.createMany({
          data: [
            {
              kind: requireName(kind),
              dedupeKey: requireName(dedupeKey),
              runAt,
              payload,
              workspaceId,
            },
          ],
          skipDuplicates: true,
        });
        return count > 0;
      },
    },
    activity: {
      async append(entries) {
        await orRefused(
          db.activityEntry.createMany({
            data: entries.map((entry) => ({
              entityType: requireName(entry.entityType),
              entityId: requireId(entry.entityId),
              actorId: requireId(entry.actorId),
              source: entry.source,
              field: requireName(entry.field),
              oldValue: entry.oldValue,
              newValue: entry.newValue,
              createdAt: entry.createdAt,
              workspaceId,
            })),
          }),
        );
      },
      async listFor(entityType, entityId, page = {}) {
        return db.activityEntry.findMany({
          where: await activityWhere(entityType, entityId, page),
          select: ACTIVITY,
          orderBy: [{ createdAt: "desc" }, { sequence: "desc" }],
          take: page.take,
        });
      },
      async firstAt(entityType, entityId, field) {
        const first = await db.activityEntry.findFirst({
          where: {
            workspaceId,
            entityType: requireName(entityType),
            entityId: requireId(entityId),
            field: requireName(field),
          },
          select: { createdAt: true },
          orderBy: [{ createdAt: "asc" }, { sequence: "asc" }],
        });
        return first?.createdAt ?? null;
      },
      async portalFeed(clientId) {
        const tasks = await db.task.findMany({
          where: {
            workspaceId,
            clientId: requireId(clientId),
            visibility: "SHARED",
          },
          select: { id: true, number: true, title: true, createdAt: true },
        });
        const taskIds = tasks.map((task) => task.id);
        if (taskIds.length === 0) {
          return { tasks, entries: [], comments: [], versions: [], approvals: [] };
        }
        const entries = await db.activityEntry.findMany({
          where: {
            workspaceId,
            entityType: "task",
            entityId: { in: taskIds },
            field: { in: ["visibility", "status"] },
          },
          select: {
            id: true,
            entityId: true,
            field: true,
            oldValue: true,
            newValue: true,
            createdAt: true,
            sequence: true,
            actor: { select: { id: true, user: { select: { name: true } } } },
          },
          orderBy: [{ createdAt: "asc" }, { sequence: "asc" }],
        });
        const comments = await db.comment.findMany({
          where: { workspaceId, taskId: { in: taskIds }, visibility: "SHARED" },
          select: {
            id: true,
            taskId: true,
            createdAt: true,
            author: { select: { id: true, user: { select: { name: true } } } },
          },
        });
        const versions = await db.deliverable.findMany({
          where: {
            workspaceId,
            taskId: { in: taskIds },
            sharedAt: { not: null },
          },
          select: { id: true, taskId: true, version: true, sharedAt: true },
        });
        const approvals = await db.approval.findMany({
          where: {
            workspaceId,
            taskId: { in: taskIds },
            deliverable: { sharedAt: { not: null } },
          },
          select: {
            id: true,
            taskId: true,
            status: true,
            requestedAt: true,
            decidedAt: true,
            deliverable: { select: { version: true } },
            decidedBy: {
              select: { id: true, user: { select: { name: true } } },
            },
          },
        });
        return {
          tasks,
          entries: entries.map(({ entityId, actor, ...entry }) => ({
            ...entry,
            taskId: entityId,
            actor: { membershipId: actor.id, name: actor.user.name },
          })),
          comments: comments.map(({ author, ...comment }) => ({
            ...comment,
            author: { membershipId: author.id, name: author.user.name },
          })),
          versions: versions.flatMap(({ sharedAt, ...version }) =>
            sharedAt ? [{ ...version, sharedAt }] : [],
          ),
          approvals: approvals.map(({ deliverable, decidedBy, ...approval }) => ({
            ...approval,
            version: deliverable.version,
            decidedBy: decidedBy && {
              membershipId: decidedBy.id,
              name: decidedBy.user.name,
            },
          })),
        };
      },
    },
  };
}

export function forWorkspace(
  ctx: WorkspaceContext,
  client?: PrismaClient,
): WorkspaceData {
  const workspaceId: unknown = ctx?.workspaceId;
  if (!isUsableId(workspaceId) || workspaceId.trim() === "") {
    throw new MissingWorkspaceContextError();
  }
  const db = withTenantGuard(client ?? defaultDbClient());

  return {
    ...scopedData(db, workspaceId),
    // The transaction client of an extended client keeps the extension.
    // In a burst of writes a transaction queues for a connection: wait longer
    // than Prisma's 2 s default rather than fail the person's action (P2028).
    transaction: (fn) =>
      db.$transaction((tx) => fn(scopedData(tx, workspaceId)), {
        maxWait: 10_000,
      }),
  };
}
