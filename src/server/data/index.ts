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
  type RecurrenceFreq,
  type RecurrenceRunKind,
  type Role,
  type SavedViewSurface,
  type StatusCategory,
  type TaskApprovalState,
  type Visibility,
  type Workspace,
} from "../../generated/prisma/client";
import type { GroupCount } from "../../lib/task-groups";
import type { GroupBy } from "../../lib/task-query";
import { mayReadReplies, mayWhatsApp } from "../../lib/whatsapp-consent";
import { DECISION_FIELD, parseDecision, reportedAtOfKey } from "../../lib/report-confirm";
import { defaultDbClient } from "../db";
import {
  InvitationExistsError,
  MemberNotAddedError,
  MissingWorkspaceContextError,
  NameTakenError,
  NotFoundError,
} from "./errors";
import { withTenantGuard } from "./guard";
import {
  readPortalFeed,
  type PortalFeedPage,
  type PortalFeedRow,
} from "./portal-feed";

export type { PortalFeedPage, PortalFeedRow, StatusWording } from "./portal-feed";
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

/** A template notice as the Workspace mode page shows it (E09 S71). */
export interface ModeNoticeRecord {
  id: string;
  templateId: string;
  templateName: string;
  fieldCount: number;
  createdAt: Date;
}

/** A forwarding address (E10 S80). The token is a secret: never log it in full. */
export interface CaptureAddressRecord {
  id: string;
  /** Null for the workspace's own address. */
  projectId: string | null;
  token: string;
  active: boolean;
  createdAt: Date;
  rotatedAt: Date | null;
}

/** An allowed sender and what it stands for (E10 S80). */
export interface AllowedSenderRecord {
  id: string;
  kind: "EMAIL" | "DOMAIN" | "PHONE";
  value: string;
  client: { id: string; name: string } | null;
  person: { id: string; name: string | null; email: string } | null;
  createdAt: Date;
}

/** The message that created a task (E10 S82), with where it was sent. */
export interface CreatedMessageRecord {
  id: string;
  receivedAt: Date;
  subject: string | null;
  /** Null once the text was removed. */
  body: string | null;
  sender: string | null;
  attachmentCount: number;
  skippedFiles: string[];
  /** Null when the address is gone; `projectName` is null for the workspace address. */
  address: { projectName: string | null } | null;
}

/** A message that was not turned into work, as metadata only (E10 S80). */
export interface UnmatchedMessageRecord {
  id: string;
  receivedAt: Date;
  senderHash: string;
  outcome: "UNMATCHED" | "REJECTED_SENDER" | "REJECTED_ADDRESS";
  reason: string | null;
  addressId: string | null;
  /** Email or WhatsApp (E10 S88). */
  channel: "EMAIL" | "WHATSAPP";
  /** The short number of the task the message was matched to (E10 S85); null for none. */
  taskNumber: number | null;
}

/** A reply that was matched to a task (E10 S85): what "View reply" shows. */
export interface ReplyMessageRecord {
  id: string;
  taskId: string;
  channel: "EMAIL" | "WHATSAPP";
  receivedAt: Date;
  /** Null once the text was removed (30 days) or for a reply that was never kept. */
  subject: string | null;
  body: string | null;
  /** The sender as written, "Name <a@b.example>". */
  sender: string | null;
  reason: string | null;
}

/** A parsed file to keep for mapping and running (E09 S74). */
export interface NewImportBatch {
  createdById: string;
  fileName: string;
  /** Lower-case hex sha256 of the uploaded file. */
  fileSha256: string;
  fileSize: number;
  fileKind: "CSV" | "XLSX";
  sheetName: string | null;
  headers: string[];
  rowCount: number;
  columnCount: number;
}

/** An import batch as stored (the rows are read apart). */
export interface ImportBatchRecord extends NewImportBatch {
  id: string;
  status: "UPLOADED" | "MAPPED" | "RUNNING" | "DONE";
  createdAt: Date;
  /** E09 S75: a task field key per column, "" for none; empty until mapped. */
  mapping: string[];
  dateOrder: "dmy" | "mdy" | null;
  /** "field<TAB>value<TAB>id" entries. */
  fixes: string[];
  mappedAt: Date | null;
  /** E09 S76: who saved the mapping. */
  mappedById: string | null;
  /** Who started the run, and so whose rights it runs under. */
  startedById: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  /** How many times the run was started; part of the key of its jobs. */
  runNo: number;
  /** Why the run stopped by itself; null otherwise. */
  stoppedReason: "role" | "deactivated" | null;
}

/** An export of the whole workspace as stored (E11 S91). */
export interface WorkspaceExportRecord {
  id: string;
  requestedById: string;
  status: "PREPARING" | "READY" | "FAILED" | "EXPIRED";
  step: "records" | "files" | "packing";
  progress: number;
  filesDone: number;
  filesTotal: number;
  fileName: string | null;
  size: number | null;
  storageKey: string | null;
  tableCount: number | null;
  recordCount: number | null;
  fileCount: number | null;
  failure: "files" | "other" | null;
  createdAt: Date;
  finishedAt: Date | null;
  expiresAt: Date | null;
}

/** What a finished export is. */
export interface WorkspaceExportResult {
  fileName: string;
  size: number;
  storageKey: string;
  tableCount: number;
  recordCount: number;
  fileCount: number;
  finishedAt: Date;
  expiresAt: Date;
}

/** A personal data request as stored (E11 S93). It names its person by id and role only. */
export interface DataRequestRecord {
  id: string;
  number: number;
  kind: "ACCESS" | "ERASURE";
  status: "PREPARING" | "READY" | "DONE" | "FAILED" | "EXPIRED";
  requestedById: string;
  subjectMembershipId: string | null;
  subjectInvitationId: string | null;
  subjectRole: Role;
  step: "gathering" | "writing" | "packing";
  progress: number;
  fileName: string | null;
  size: number | null;
  storageKey: string | null;
  tableCount: number | null;
  recordCount: number | null;
  failure: "account" | "comments" | "records" | "other" | null;
  summary: string | null;
  createdAt: Date;
  /** When it last changed: how an erasure that was started and never finished is told. */
  updatedAt: Date;
  finishedAt: Date | null;
  expiresAt: Date | null;
}

/** Someone a request can be about: a member, or a person invited who has not joined. */
export interface DataSubject {
  kind: "member" | "invited";
  /** The membership id, or the invitation id. */
  id: string;
  role: Role;
  clientId: string | null;
  name: string | null;
  email: string;
  deactivatedAt: Date | null;
  /** An erased person: their data is already gone. */
  erased: boolean;
}

/** What a finished access copy is. */
export interface DataRequestFile {
  fileName: string;
  size: number;
  storageKey: string;
  tableCount: number;
  recordCount: number;
  finishedAt: Date;
  expiresAt: Date;
}

const DATA_REQUEST = {
  id: true,
  number: true,
  kind: true,
  status: true,
  requestedById: true,
  subjectMembershipId: true,
  subjectInvitationId: true,
  subjectRole: true,
  step: true,
  progress: true,
  fileName: true,
  size: true,
  storageKey: true,
  tableCount: true,
  recordCount: true,
  failure: true,
  summary: true,
  createdAt: true,
  updatedAt: true,
  finishedAt: true,
  expiresAt: true,
} as const;

/** The tables of a workspace that an export reads, by model name. */
export const EXPORT_READERS = {
  Workspace: "workspace",
  Membership: "membership",
  Invitation: "invitation",
  ClientCompany: "clientCompany",
  ClientManager: "clientManager",
  Project: "project",
  TaskStatus: "taskStatus",
  Task: "task",
  Deliverable: "deliverable",
  Approval: "approval",
  ApprovalMessage: "approvalMessage",
  SavedView: "savedView",
  Notification: "notification",
  NotificationPreference: "notificationPreference",
  ChecklistItem: "checklistItem",
  ModeNotice: "modeNotice",
  ImportBatch: "importBatch",
  ImportRow: "importRow",
  RecurrenceRule: "recurrenceRule",
  RecurrenceRun: "recurrenceRun",
  CustomField: "customField",
  CustomFieldOption: "customFieldOption",
  CustomFieldValue: "customFieldValue",
  ActivityEntry: "activityEntry",
  TaskWatcher: "taskWatcher",
  Tag: "tag",
  TaskTag: "taskTag",
  Comment: "comment",
  CommentMention: "commentMention",
  CaptureAddress: "captureAddress",
  AllowedSender: "allowedSender",
  InboundMessage: "inboundMessage",
} as const;

/** The column names of an exported table, as the database client names them. */
export function exportScalars(model: keyof typeof EXPORT_READERS): string[] {
  const names = (Prisma as unknown as Record<string, Record<string, string> | undefined>)[
    `${model}ScalarFieldEnum`
  ];
  if (!names) throw new Error(`No columns for ${model}.`);
  return Object.values(names);
}

const EXPORT_RECORD = {
  id: true,
  requestedById: true,
  status: true,
  step: true,
  progress: true,
  filesDone: true,
  filesTotal: true,
  fileName: true,
  size: true,
  storageKey: true,
  tableCount: true,
  recordCount: true,
  fileCount: true,
  failure: true,
  createdAt: true,
  finishedAt: true,
  expiresAt: true,
} as const;

/** What step 2 stores on the batch, and for each row whether it is skipped. */
export interface ImportMappingSave {
  mapping: string[];
  dateOrder: "dmy" | "mdy";
  fixes: string[];
  mappedAt: Date;
  mappedById: string;
  rows: { rowNumber: number; skipped: boolean; reason: string | null }[];
}

export type ImportRowState = "PENDING" | "CREATED" | "SKIPPED" | "FAILED" | "ALREADY";

/** One stored row of a batch. */
export interface ImportRowRecord {
  rowNumber: number;
  cells: string[];
  status: ImportRowState;
  taskId: string | null;
  reason: string | null;
}

/** What the run decided for one row (E09 S76). */
export type ImportRowResult =
  | { rowNumber: number; status: "CREATED" | "ALREADY"; taskId: string; reason: string | null }
  | { rowNumber: number; status: "SKIPPED" | "FAILED"; reason: string };

/** A notification to store (E07 S124). */
export interface NewNotification {
  recipientId: string;
  event: NotificationEvent;
  /** Null only for a notice about a recurrence rule, a template or the day (S140). */
  taskId: string | null;
  /** The rule a RECURRENCE_SKIPPED notice is about. */
  recurrenceRuleId?: string | null;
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

/** A task a WhatsApp reminder may be about (E10 S87); it always has a due date. */
export type ReminderTask = Omit<EscalationTask, "dueDate"> & { dueDate: Date };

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
  /** Null for a notice about a recurrence rule (E08 S66). */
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
  } | null;
  /** RECURRENCE_SKIPPED: the rule the notice is about, as it is now. */
  rule: {
    id: string;
    title: string;
    clientId: string;
    /** The rule's owner as of now. */
    ownerName: string;
    ownerDeactivated: boolean;
  } | null;
  /** MENTIONED: the comment as written, if it can be found. */
  comment: { body: string; visibility: Visibility } | null;
  /** APPROVAL_DECIDED: how the request was decided, if it can be found. */
  decision: "APPROVED" | "CHANGES_REQUESTED" | null;
  /**
   * REPORT_DECIDED (E10 S86): what was decided about the reported "Done" and the
   * note given, read from the History entry; null for any other row.
   */
  report: { decision: "confirmed" | "dismissed"; note: string | null } | null;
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
  /** Set for a subtask (E08 S64): its parent. */
  parent: { id: string; number: number; title: string; visibility: Visibility } | null;
  /** How many subtasks it has. */
  subtaskCount: number;
  /** Set for a task a recurrence rule made (E08 S66). */
  repeat: TaskRepeat | null;
  /** An email created it (E10 S82). */
  fromEmail: boolean;
  /** Raised by an emailed "Done" and not yet confirmed or dismissed (E10 S85). */
  reportedDone: { at: Date; by: TaskPerson; via: "EMAIL" | "WHATSAPP" } | null;
}

/** What a task says of the rule that made it. */
export interface TaskRepeat {
  ruleId: string;
  freq: RecurrenceFreq;
  interval: number;
  stopped: boolean;
  /** The day the rule made it for, midnight UTC. */
  occurrenceDate: Date | null;
}

/** One subtask as the panel and the completion check read it (E08 S64). */
export interface SubtaskRecord {
  id: string;
  number: number;
  title: string;
  visibility: Visibility;
  dueDate: Date | null;
  version: number;
  statusChangedAt: Date;
  ownerId: string;
  owner: TaskPerson;
  status: StatusRecord;
}

/** What the client portal may read of one Shared subtask (E08 S64). */
export interface SharedSubtaskLine {
  number: number;
  title: string;
  dueDate: Date | null;
  status: { name: string; category: StatusCategory; role: StatusRole | null };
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
  /** Set only for a task a recurrence rule makes (E08 S65). */
  recurrenceRuleId?: string | null;
  occurrenceDate?: Date | null;
  /** Set only for a subtask (E08 S64): the task it is under. */
  parentId?: string | null;
}

/** A recurrence rule as the data layer returns it (E08 S65). */
export interface RuleRecord {
  id: string;
  title: string;
  description: string;
  clientId: string;
  projectId: string | null;
  priority: Priority;
  visibility: Visibility;
  ownerId: string;
  createdById: string;
  freq: RecurrenceFreq;
  interval: number;
  weekdays: number[];
  dayOfMonth: number | null;
  startDate: Date;
  endDate: Date | null;
  stoppedAt: Date | null;
  stoppedById: string | null;
  dueOffsetDays: number;
  checklist: string[];
  nextOccurrence: Date | null;
  createdAt: Date;
}

/** The fields of a rule that are written. */
export type NewRule = Omit<
  RuleRecord,
  "id" | "stoppedAt" | "stoppedById" | "createdAt"
>;

/** What a rule did on one day (E08 S65). */
export interface RunRecord {
  id: string;
  runDay: Date;
  kind: RecurrenceRunKind;
  retry: boolean;
  occurrenceDate: Date | null;
  taskId: string | null;
  /** The task's short number, for "Created T-318". */
  taskNumber: number | null;
  ownerName: string | null;
  skippedCount: number;
  skippedDates: Date[];
  createdAt: Date;
}

export type NewRun = Omit<RunRecord, "id" | "createdAt" | "taskNumber">;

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
  /** true: only tasks a recurrence rule made; false: only the others (E08 S66). */
  recurring?: boolean;
  /** Custom field conditions (E08 S69), ANDed with each other and the rest. */
  customFields?: CustomCondition[];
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
  /** Only tasks an email created (E10 S82). ANDed like the rest. */
  fromEmail?: boolean;
  /** Only tasks an email created that have no client yet (E10 S82). ANDed like the rest. */
  needsTriage?: boolean;
  /** Only tasks with "Reported done" raised (E10 S86). ANDed like the rest. */
  reportedDone?: boolean;
  /** Not the ones this membership reported (E10 S86); with `reportedDone`. */
  notReportedBy?: string;
}

/** Where an export page ends: the due date (null if undated) and number of its last task. */
export interface ExportCursor {
  dueDate: Date | null;
  number: number;
}

/** One task as an export reads it: the columns of the file, nothing else. */
export interface ExportTaskRow extends ExportCursor {
  title: string;
  priority: Priority;
  visibility: Visibility;
  approvalState: TaskApprovalState;
  startDate: Date | null;
  owner: { name: string | null; email: string };
  status: { name: string };
  client: { name: string } | null;
  project: { name: string } | null;
  tags: string[];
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
  /** Ticked and all items of the checklist (E08 S63); absent with no items. */
  checklist?: { done: number; total: number };
  /** The number of the parent of a subtask (E08 S64). */
  parentNumber?: number;
  /** Done and all subtasks of a parent (E08 S64); absent with none. */
  subtasks?: { done: number; total: number };
  /** The rule that made it (E08 S66); absent for a one-time task. */
  repeat?: Omit<TaskRepeat, "occurrenceDate">;
  /** Set when an email created it (E10 S82); `triage` while it has no client. */
  email?: { triage: boolean };
  /** "Reported done" is raised and not yet decided (E10 S85); who and when (S86). */
  reportedDone?: { at: Date; by: string; via: "EMAIL" | "WHATSAPP" };
}

/** A custom field definition with its dropdown options (E08 S68). */
export interface CustomFieldRecord {
  id: string;
  name: string;
  type: "TEXT" | "NUMBER" | "DATE" | "DROPDOWN";
  position: number;
  archivedAt: Date | null;
  /** The person's name (else email) who archived it. */
  archivedByName: string | null;
  options: {
    id: string;
    name: string;
    position: number;
    retiredAt: Date | null;
  }[];
}

/** What one task holds for one field (E08 S69); only the matching part is set. */
export interface CustomValueRecord {
  fieldId: string;
  text: string | null;
  /** A plain decimal such as "150000" or "1250.5". */
  number: string | null;
  /** YYYY-MM-DD. */
  day: string | null;
  optionId: string | null;
}

export type CustomValueWrite =
  | { text: string }
  | { number: string }
  | { day: string }
  | { optionId: string };

/** One custom field condition of a task filter (E08 S69); all must hold. */
export type CustomCondition =
  | { fieldId: string; kind: "text"; contains: string }
  | { fieldId: string; kind: "number"; min?: string; max?: string }
  /** YYYY-MM-DD, both ends included. */
  | { fieldId: string; kind: "date"; from?: string; to?: string }
  | { fieldId: string; kind: "options"; optionIds: string[] };

/** How many values and tasks hold what (an Admin's counts). */
export interface CustomUsage {
  /** Tasks holding a value, by field id. */
  fields: Record<string, number>;
  /** Tasks holding a dropdown option, by option id. */
  options: Record<string, number>;
  values: number;
  tasks: number;
}

export interface NewCustomField {
  name: string;
  type: CustomFieldRecord["type"];
  position: number;
  createKey?: string | null;
}

/** One step of a task's checklist (E08 S63). */
export interface ChecklistRecord {
  id: string;
  text: string;
  done: boolean;
  /** Orders the list; gaps are fine. */
  position: number;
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

/** A file or a link, as stored. */
export interface NewDeliverable {
  taskId: string;
  kind: "FILE" | "LINK";
  url: string | null;
  fileName: string | null;
  size: number | null;
  storageKey: string | null;
  addedById: string;
  /** The WhatsApp message a photo or file came with (E10 S89); omitted for every other version. */
  sourceMessageId?: string | null;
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
  /** Where it came from, when it came with a message (E10 S89); `kept` is false once the text is removed. */
  sourceMessage: { channel: "EMAIL" | "WHATSAPP"; kept: boolean } | null;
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
  /** When it was decided, withdrawn or replaced; null only while it waits. */
  settledAt: Date | null;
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
  /** When it was decided, withdrawn or replaced; null only while it waits. */
  settledAt: Date | null;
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
  /** The inbound message the change was made from (E10 S85). */
  sourceMessageId?: string | null;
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
  fold?: { at: Date; keep: string | string[] };
}

export interface ScopedData {
  workspace: {
    get(): Promise<Workspace>;
    update(changes: {
      name?: string;
      /** The status a client's approval moves a task to; null for the default. */
      postApprovalStatusId?: string | null;
      /** Advanced (true) or Simple (false) mode (E08 S67). */
      advancedMode?: boolean;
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
    /** Those of them whose personal data was erased (S93): they cannot return. */
    erasedIds(): Promise<Set<string>>;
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
    /**
     * The staff (not Clients, not deactivated) who have WhatsApp on, with their
     * number, for the S80 list of registered numbers (E10 S88). The number never
     * leaves the server unmasked.
     */
    whatsappNumbers(): Promise<
      {
        id: string;
        name: string | null;
        email: string;
        phone: string;
        optInAt: Date;
        /** They have reviewed the text that says replies are read. */
        reviewed: boolean;
      }[]
    >;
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
    /**
     * A new link for a pending invitation, if `from` is still its link. False
     * when it is not: replaced, accepted or cancelled meanwhile.
     */
    replaceLink(
      id: string,
      link: { from: string; to: string; invitedById: string },
    ): Promise<boolean>;
    /** Whether this is still the link of a pending invitation. */
    hasLink(id: string, tokenHash: string): Promise<boolean>;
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
    /** As `get`, making others who edit the client wait for this transaction. */
    hold(id: string): Promise<ClientRecord>;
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
    /** Every task with the status, and whether a reported "Done" waits on it. */
    withStatus(
      statusId: string,
    ): Promise<{ id: string; version: number; reported: boolean }[]>;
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
    /** The same by id; null for an id that is not a task of this workspace. */
    findById(id: string): Promise<TaskRow | null>;
    /**
     * A parent's subtasks (E08 S64), in the order they were made. Pass
     * `sharedOnly` for what a client may see. Without relations to the task.
     */
    subtasksOf(
      parentId: string,
      options?: { sharedOnly?: boolean },
    ): Promise<SubtaskRecord[]>;
    /**
     * How many subtasks each of these parents has, and how many are in a Done
     * category: one read for a whole page, never one per row. Parents with
     * none are left out.
     */
    subtaskCounts(
      parentIds: string[],
      options?: { sharedOnly?: boolean },
    ): Promise<Map<string, { done: number; total: number }>>;
    /**
     * The client portal's read of a task's Shared subtasks: only those of this
     * company, and only the columns a client sees.
     */
    sharedSubtasksOf(
      clientId: string,
      parentNumber: number,
    ): Promise<SharedSubtaskLine[]>;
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
     * The next `take` tasks a filter holds after `after`, in the order of `page`
     * (due date, undated last either way, then number) but by keyset, not by
     * skipping, for an export (E09 S78). `after` is the last row of the page
     * before (null for the first page); `take` is at most 1,000.
     */
    exportRows(
      filter: TaskFilter,
      options: {
        latestFirst: boolean;
        after: ExportCursor | null;
        take: number;
      },
    ): Promise<ExportTaskRow[]>;
    /**
     * Writes only if the task is still at `version`, and raises it. False if it
     * has moved on.
     */
    update(id: string, version: number, next: TaskUpdate): Promise<boolean>;
    /**
     * Files a task that has no client under one (E10 S82), and raises its
     * version, only if it is still at `version` and still has no client; with
     * `owner` it is given to that person in the same write. False otherwise.
     */
    setClient(
      id: string,
      version: number,
      clientId: string,
      owner?: { ownerId: string; assignedById: string },
    ): Promise<boolean>;
    /**
     * Raises "Reported done" (E10 S85) for this person, only if it is not raised
     * already. The task's status and version are not touched. False if it was
     * already raised or the task is not here.
     */
    reportDone(
      id: string,
      membershipId: string,
      at: Date,
      via?: "EMAIL" | "WHATSAPP",
    ): Promise<boolean>;
    /** The raised "Reported done" of a task (E10 S86): when and by whom. Null if none. */
    report(id: string): Promise<{ at: Date; byId: string } | null>;
    /**
     * Takes "Reported done" down (E10 S86), only if it is still the one raised at
     * `at`. The status and version are not touched. False if it was already gone
     * or raised again since.
     */
    clearReport(id: string, at: Date): Promise<boolean>;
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
   * "A template turned Advanced mode on" (E09 S71): one row per Admin for each
   * template apply that changed the mode, dismissed by that Admin alone.
   */
  modeNotices: {
    /** One row for each of these people, all with the same template facts. */
    createFor(
      membershipIds: string[],
      notice: { templateId: string; templateName: string; fieldCount: number },
    ): Promise<void>;
    /** The person's newest notice they have not dismissed; null if none. */
    latestFor(membershipId: string): Promise<ModeNoticeRecord | null>;
    /** Dismisses the person's own notice. False if it is not theirs or unknown. */
    dismiss(id: string, membershipId: string, now: Date): Promise<boolean>;
  };
  /** Forwarding addresses (E10 S80). Staff only; never reaches the portal. */
  captureAddresses: {
    /** The workspace's own address first, then the projects' in creation order. */
    list(): Promise<CaptureAddressRecord[]>;
    /** The workspace's own address; made with this token if there is none. */
    ensureWorkspace(token: string): Promise<CaptureAddressRecord>;
    /**
     * The project's address, made with this token (on) if it has none. Throws
     * NotFoundError for a project that is not here and NameTakenError if the
     * token is taken or the project has an address already.
     */
    createForProject(projectId: string, token: string): Promise<CaptureAddressRecord>;
    /** Null if it is not here. */
    get(id: string): Promise<CaptureAddressRecord | null>;
    /** False if it is not here. */
    setActive(id: string, active: boolean): Promise<boolean>;
    /** Replaces the token; the old one is unknown from then on. False if not here. */
    rotate(id: string, token: string, now: Date): Promise<boolean>;
  };
  /** Who may send mail that becomes work (E10 S80). Staff only. */
  allowedSenders: {
    /** Oldest first. */
    list(): Promise<AllowedSenderRecord[]>;
    /**
     * `value` is stored as given (the caller lowercases and validates it).
     * NameTakenError if the workspace has it already; NotFoundError if the
     * client or person is not here.
     */
    add(
      kind: "EMAIL" | "DOMAIN",
      value: string,
      mapping: { clientId?: string | null; membershipId?: string | null },
    ): Promise<AllowedSenderRecord>;
    /** False if it is not here. */
    remove(id: string): Promise<boolean>;
    /** The entry that allows this sender: the exact email, else its domain. */
    match(email: string, domain: string): Promise<AllowedSenderRecord | null>;
  };
  /** Inbound messages (E10 S80 reads them; S81 writes them). Staff only. */
  inboundMessages: {
    /** Rejected or unmatched messages since `since`, newest first, with the full count. */
    listUnmatched(
      since: Date,
      take: number,
    ): Promise<{ rows: UnmatchedMessageRecord[]; total: number }>;
    /**
     * Writes the message row (metadata only). Null when the dedupe key is taken
     * already (the same message twice, also two at once): the unique insert is
     * the lock, and nothing else is written.
     */
    record(input: {
      channel: "EMAIL" | "WHATSAPP";
      externalId: string | null;
      dedupeKey: string;
      receivedAt: Date;
      senderHash: string;
      outcome: "UNMATCHED" | "REJECTED_SENDER" | "REJECTED_ADDRESS";
      reason: string | null;
      addressId: string | null;
    }): Promise<{ id: string } | null>;
    /**
     * Makes a recorded message the source of the task it created (E10 S82): the
     * outcome becomes CREATED and the text, sender and attachment facts are
     * kept. Call it in the transaction that creates the task. False if the row
     * is not an unhandled UNMATCHED one of this workspace.
     */
    markCreated(
      id: string,
      input: {
        taskId: string;
        subject: string;
        body: string;
        sender: string;
        attachmentCount: number;
        skippedFiles: string[];
      },
    ): Promise<boolean>;
    /**
     * Records what became of a matched reply (E10 S85): the outcome (UPDATED,
     * REPORTED, or UNMATCHED for a reply that changed nothing), why, the task, and
     * the text as the task's own record (`body` null when it is not kept). Call it
     * in the transaction that applies the reply. False if the row is not an
     * unhandled UNMATCHED one of this workspace, so a second delivery applies
     * nothing.
     */
    markReply(
      id: string,
      input: {
        taskId: string;
        outcome: "UPDATED" | "REPORTED" | "UNMATCHED";
        reason: string;
        subject: string | null;
        body: string | null;
        sender: string | null;
        attachmentCount: number;
        skippedFiles: string[];
      },
    ): Promise<boolean>;
    /** Matched replies by id, only those of this task (E10 S85). */
    repliesOf(taskId: string, ids: string[]): Promise<ReplyMessageRecord[]>;
    /**
     * Removes the text (subject and body) of matched messages received before
     * `before`, except the one that created a task (E10 S82). Returns how many.
     */
    pruneText(before: Date): Promise<number>;
    /**
     * The task a thread belongs to (E10 S83): the newest earlier message of this
     * workspace that has a task and whose message id is one of `ids`. Null if none.
     */
    threadTask(ids: string[]): Promise<string | null>;
    /** Sets why a read message was not turned into work (UNMATCHED rows only). */
    setReason(id: string, reason: string): Promise<void>;
    /** The message that created this task (E10 S82); null if none. */
    createdTask(taskId: string): Promise<CreatedMessageRecord | null>;
    /** Messages that were read (not rejected) since `since`, optionally one sender's. */
    countProcessed(since: Date, senderHash?: string): Promise<number>;
    /** Deletes unmatched and rejected rows received before `before`. Returns how many. */
    prune(before: Date): Promise<number>;
  };
  /**
   * Exports of the whole workspace (E11 S91). Admin only, checked by the
   * caller. At most one is PREPARING or READY (a partial unique index).
   */
  exports: {
    /** The newest export of the workspace; null if none was ever made. */
    latest(): Promise<WorkspaceExportRecord | null>;
    /** Null if it is not in this workspace. */
    get(id: string): Promise<WorkspaceExportRecord | null>;
    /** The one that is PREPARING or READY; null if none. */
    live(): Promise<WorkspaceExportRecord | null>;
    /** Adds a PREPARING export; a second live one throws NameTakenError. */
    begin(requestedById: string): Promise<WorkspaceExportRecord>;
    /** READY to EXPIRED, whatever the time; the storage key to delete, or null if it was not READY. */
    retire(id: string): Promise<{ storageKey: string | null } | null>;
    /** READY and past `now` to EXPIRED; the storage key to delete, or null if nothing changed. */
    expireDue(id: string, now: Date): Promise<{ storageKey: string | null } | null>;
    /** While PREPARING only. */
    progress(
      id: string,
      state: { step: "records" | "files" | "packing"; progress: number; filesDone: number; filesTotal: number },
    ): Promise<void>;
    /** PREPARING to READY. False if it was no longer PREPARING (the file is then not wanted). */
    finish(id: string, result: WorkspaceExportResult): Promise<boolean>;
    /** PREPARING to FAILED, at the step it had reached. */
    fail(id: string, failure: "files" | "other", now: Date): Promise<boolean>;
    /** The rows of one table of this workspace, in id order after `afterId`. Members come with name, email and phone. */
    page(
      model: keyof typeof EXPORT_READERS,
      afterId: string | null,
      take: number,
    ): Promise<Record<string, unknown>[]>;
    count(model: keyof typeof EXPORT_READERS): Promise<number>;
    /** The uploaded files of deliverables (not links), in id order. */
    files(afterId: string | null, take: number): Promise<{ id: string; fileName: string; storageKey: string }[]>;
    fileCount(): Promise<number>;
  };
  /**
   * Personal data requests (E11 S93), the audit record. Admin only, checked by
   * the caller. `begin` needs `tasks.holdNumbering()` called first in the same
   * transaction, so that two requests never get the same number. Whatever
   * touches a person's account is in src/server/identity, not here.
   */
  dataRequests: {
    /** Newest first. */
    list(): Promise<DataRequestRecord[]>;
    /** Null if it is not in this workspace. */
    get(id: string): Promise<DataRequestRecord | null>;
    /** Everyone a request can be about: members (client users too) and pending invitations. */
    subjects(): Promise<DataSubject[]>;
    /** One of them; null if it is not in this workspace. */
    subject(kind: "member" | "invited", id: string): Promise<DataSubject | null>;
    /** Adds a PREPARING request, with the next number. */
    begin(request: {
      kind: "ACCESS" | "ERASURE";
      requestedById: string;
      subject: { kind: "member" | "invited"; id: string; role: Role };
    }): Promise<DataRequestRecord>;
    /** While PREPARING only. */
    progress(
      id: string,
      state: { step: "gathering" | "writing" | "packing"; progress: number },
    ): Promise<void>;
    /** An access copy PREPARING to READY. False if it was no longer PREPARING (the file is then not wanted). */
    finish(id: string, result: DataRequestFile): Promise<boolean>;
    /** PREPARING to FAILED, with where it stopped. */
    fail(id: string, failure: "account" | "comments" | "records" | "other", now: Date): Promise<boolean>;
    /** FAILED back to PREPARING, for Try again. False if it was not FAILED. */
    retry(id: string, now: Date): Promise<boolean>;
    /** READY and past `now` to EXPIRED; the storage key to delete, or null if nothing changed. */
    expireDue(id: string, now: Date): Promise<{ storageKey: string | null } | null>;
  };
  /**
   * Uploaded spreadsheets as parsed text (E09 S74). Staff only. Call
   * `createBatch` inside a transaction, so that a batch never exists without
   * all of its rows.
   */
  imports: {
    /** The batches of this workspace made from a file with this hash. */
    repeatsOf(fileSha256: string): Promise<{ times: number; lastAt: Date | null }>;
    /** How many batches this person has made after `since`. */
    batchesBy(membershipId: string, since: Date): Promise<number>;
    /** Stores the batch (UPLOADED) and its rows; returns the batch id. */
    createBatch(
      batch: NewImportBatch,
      rows: readonly { rowNumber: number; cells: string[] }[],
    ): Promise<string>;
    /** Null if it is not in this workspace. */
    batch(id: string): Promise<ImportBatchRecord | null>;
    /** In row order, from the row after `afterRow`. */
    rows(batchId: string, afterRow: number, take: number): Promise<ImportRowRecord[]>;
    /**
     * Keeps the mapping, marks the batch MAPPED and sets each row PENDING or
     * SKIPPED with its reason. Only while the batch is UPLOADED or MAPPED:
     * false, with nothing written, if it has been run since. Call inside a
     * transaction.
     */
    saveMapping(id: string, save: ImportMappingSave): Promise<boolean>;
    /**
     * MAPPED to RUNNING, once: false (nothing written) if the batch is in any
     * other state, so two starts make one run. `runNo` becomes 1.
     */
    start(id: string, startedById: string, now: Date): Promise<boolean>;
    /**
     * A run that is RUNNING and not finished goes on under `startedById`: the
     * run number rises and a stop is forgotten. False if the batch is not
     * RUNNING or its run number is no longer `runNo`.
     */
    resume(id: string, runNo: number, startedById: string): Promise<boolean>;
    /** Notes that a RUNNING batch stopped by itself and why. */
    stop(id: string, runNo: number, reason: "role" | "deactivated"): Promise<void>;
    /** RUNNING to DONE. False if it was not RUNNING. */
    finish(id: string, now: Date): Promise<boolean>;
    /** The next `take` rows still PENDING, in row order. */
    pendingRows(batchId: string, take: number): Promise<ImportRowRecord[]>;
    /** Writes what the run decided for each row (they must still be PENDING). */
    settleRows(batchId: string, results: readonly ImportRowResult[]): Promise<void>;
    /** How many rows each state has; states with none are left out. */
    rowCounts(batchId: string): Promise<Partial<Record<ImportRowState, number>>>;
    /**
     * The rows in one of these states, in row order, from the row after
     * `afterRow`; `take` of them.
     */
    rowsIn(
      batchId: string,
      states: readonly ImportRowState[],
      afterRow: number,
      take: number,
    ): Promise<ImportRowRecord[]>;
    /**
     * The tasks that earlier runs of a file with this hash made, by row number
     * (never this batch's own).
     */
    earlierTasks(
      fileSha256: string,
      exceptBatchId: string,
    ): Promise<{ rowNumber: number; taskId: string }[]>;
    /** The batches that are RUNNING. */
    running(): Promise<{ id: string; runNo: number }[]>;
    /**
     * The earlier runs (started, whatever came of them) of a file with this
     * hash, newest first, with how many tasks each made.
     */
    earlierRuns(
      fileSha256: string,
      exceptBatchId: string,
    ): Promise<{ id: string; startedAt: Date | null; startedById: string | null; created: number }[]>;
  };
  /**
   * Checklist items (E08 S63). Call the writes inside a transaction that holds
   * the task (holdVisibleTask), which keeps two edits of one list apart.
   */
  checklist: {
    /** The task's items in the order added. */
    list(taskId: string): Promise<ChecklistRecord[]>;
    /** How many items the task has. */
    count(taskId: string): Promise<number>;
    /** Added at the end, unticked. */
    add(taskId: string, text: string): Promise<ChecklistRecord>;
    /** Put back in its old place (an Undo): the same position, a new id. */
    restore(
      taskId: string,
      item: Omit<ChecklistRecord, "id">,
    ): Promise<ChecklistRecord>;
    /** The item as it is stored; null for an id that is not on this task. */
    find(taskId: string, id: string): Promise<ChecklistRecord | null>;
    /** False if the item is not on this task. */
    setDone(taskId: string, id: string, done: boolean, now: Date): Promise<boolean>;
    setText(taskId: string, id: string, text: string): Promise<boolean>;
    remove(taskId: string, id: string): Promise<boolean>;
  };
  /**
   * Custom field definitions and dropdown options (E08 S68). Writes belong
   * inside a transaction that has called `tasks.holdNumbering()`, which keeps
   * two edits and the cap apart.
   */
  customFields: {
    /** Active fields in order, then archived ones (newest archived first); each with its options in order. */
    list(): Promise<CustomFieldRecord[]>;
    find(id: string): Promise<CustomFieldRecord | null>;
    /** The field a retried create already made, by its one-time key. */
    findByKey(key: string): Promise<CustomFieldRecord | null>;
    create(field: NewCustomField): Promise<{ id: string }>;
    rename(id: string, name: string): Promise<void>;
    place(id: string, position: number): Promise<void>;
    /** Archives (a date and who) or restores (null) a field. */
    setArchived(
      id: string,
      archived: { at: Date; by: string } | null,
      position?: number,
    ): Promise<void>;
    createOption(
      fieldId: string,
      option: { name: string; position: number; retired: boolean; now: Date },
    ): Promise<{ id: string }>;
    updateOption(
      fieldId: string,
      id: string,
      changes: { name: string; position: number; retiredAt: Date | null },
    ): Promise<void>;
    removeOption(fieldId: string, id: string): Promise<void>;
  };
  /**
   * What tasks hold for custom fields (E08 S69). A row exists only while a value
   * is set. Call the writes inside a transaction that holds the task
   * (holdVisibleTask), which keeps two edits of one task apart.
   */
  customValues: {
    /** The task's values, one per field that has one. */
    forTask(taskId: string): Promise<CustomValueRecord[]>;
    /** The one value, or null. */
    find(taskId: string, fieldId: string): Promise<CustomValueRecord | null>;
    /** Replaces or adds the task's value for the field. */
    set(taskId: string, fieldId: string, value: CustomValueWrite): Promise<void>;
    /** False if the task had no value for the field. */
    clear(taskId: string, fieldId: string): Promise<boolean>;
    usage(): Promise<CustomUsage>;
  };
  /**
   * Recurrence rules and what they did (E08 S65). Writes belong inside a
   * transaction that has called `tasks.holdNumbering()`, which keeps two runs
   * and two edits apart.
   */
  recurrence: {
    create(rule: NewRule): Promise<RuleRecord>;
    get(id: string): Promise<RuleRecord | null>;
    /** Every rule, newest first. */
    list(): Promise<RuleRecord[]>;
    /** How many rules exist, stopped ones included. */
    count(): Promise<number>;
    /** Rules not stopped whose next day is on or before `day`, by next day. */
    due(day: Date, take: number): Promise<RuleRecord[]>;
    /** Writes the schedule and template fields (never client or stop state). */
    update(id: string, rule: Partial<NewRule>): Promise<boolean>;
    setNext(id: string, next: Date | null): Promise<void>;
    /** False if it was stopped already. */
    stop(id: string, byId: string, now: Date): Promise<boolean>;
    /** Whether a task exists for this rule and day. */
    hasTask(ruleId: string, day: Date): Promise<boolean>;
    /** False if the rule already has a line for that run day. */
    addRun(ruleId: string, run: NewRun): Promise<boolean>;
    /** Newest first. */
    runs(ruleId: string, take: number): Promise<RunRecord[]>;
    /** The kind of the latest line before `day`, if any. */
    lastRunKind(ruleId: string, day: Date): Promise<RecurrenceRunKind | null>;
    /** How many tasks the rule made. */
    taskCount(ruleId: string): Promise<number>;
    /** How many tasks each rule made (E08 S66: the list's "15 created"). */
    taskCounts(): Promise<Map<string, number>>;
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
    /**
     * The stored queries of the workspace's views that hold a custom field
     * filter (E08 S69), all owners and pages, for an Admin's counts.
     */
    customFilterQueries(): Promise<string[]>;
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
    /**
     * The open tasks (not Done, not Parked, not Reported done) of one owner that
     * are due on one of these days, by task number (E10 S87). At most 50.
     */
    reminderTasks(ownerId: string, days: Date[]): Promise<ReminderTask[]>;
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
    /** The person's own unread ones of one event about one task, newest first (E10 S86). */
    unreadOn(
      recipientId: string,
      taskId: string,
      event: NotificationEvent,
    ): Promise<NotificationLine[]>;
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
    /**
     * The tag of that name ignoring case, made if there is none. Locked until
     * the transaction ends, so that it cannot be removed before `attach` (S107).
     */
    ensure(name: string): Promise<TagRecord>;
    attach(taskId: string, tagId: string): Promise<void>;
    detach(taskId: string, tagId: string): Promise<void>;
    /** How many tasks have each tag; those with none are left out. */
    taskCounts(): Promise<{ tagId: string; count: number }[]>;
    /** Locks the tag until the transaction ends; null if it is not here. */
    hold(id: string): Promise<TagRecord | null>;
    /** Only a tag no task has. */
    remove(id: string): Promise<void>;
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
    /**
     * How many files this person has attached in the app after `since`, removed
     * ones too: read from the History, which nothing can be taken out of.
     */
    uploadsBy(membershipId: string, since: Date): Promise<number>;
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
      /** A task notification (E10 S85): its headers, Message-ID and task. */
      notification?: {
        headers: Record<string, string>;
        /** The Message-ID without angle brackets. */
        messageId: string | null;
        /** Null for a mail about no one task (the daily digest). */
        taskId: string | null;
      };
    }): Promise<string>;
    whatsapp(message: {
      userId: string;
      template: string;
      params: Record<string, string>;
      /** The task a reminder is about (E10 S87). */
      taskId?: string;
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
    /** The newest entry of this field, from `since` on if given (E10 S85). Null if none. */
    latestOf(
      entityType: string,
      entityId: string,
      field: string,
      since?: Date,
    ): Promise<ActivityRecord | null>;
    /** When the first entry for this field was written, if there is one. */
    firstAt(
      entityType: string,
      entityId: string,
      field: string,
    ): Promise<Date | null>;
  };
}

export interface WorkspaceData extends ScopedData {
  activity: ScopedData["activity"] & {
    /**
     * One page of the portal Activity log (S39): what a client may be told of
     * this company's Shared tasks, newest first. Not offered in a transaction,
     * whose client is guarded: the read is one raw statement (S117).
     */
    portalFeed(clientId: string, page: PortalFeedPage): Promise<PortalFeedRow[]>;
  };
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
  | "checklistItem"
  | "modeNotice"
  | "captureAddress"
  | "allowedSender"
  | "inboundMessage"
  | "importBatch"
  | "importRow"
  | "workspaceExport"
  | "dataRequest"
  | "customField"
  | "customFieldOption"
  | "customFieldValue"
  | "recurrenceRule"
  | "recurrenceRun"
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

// What the forwarding addresses screen (E10 S80) reads.
const CAPTURE_ADDRESS = {
  id: true,
  projectId: true,
  token: true,
  active: true,
  createdAt: true,
  rotatedAt: true,
} as const;

const ALLOWED_SENDER = {
  id: true,
  kind: true,
  value: true,
  createdAt: true,
  client: { select: { id: true, name: true } },
  membership: {
    select: { id: true, user: { select: { name: true, email: true } } },
  },
} as const;

const UNMATCHED_OUTCOMES: ("UNMATCHED" | "REJECTED_SENDER" | "REJECTED_ADDRESS")[] =
  ["UNMATCHED", "REJECTED_SENDER", "REJECTED_ADDRESS"];

function toAllowedSender(row: {
  id: string;
  kind: AllowedSenderRecord["kind"];
  value: string;
  createdAt: Date;
  client: { id: string; name: string } | null;
  membership: { id: string; user: { name: string | null; email: string } } | null;
}): AllowedSenderRecord {
  return {
    id: row.id,
    kind: row.kind,
    value: row.value,
    createdAt: row.createdAt,
    client: row.client,
    person: row.membership
      ? {
          id: row.membership.id,
          name: row.membership.user.name,
          email: row.membership.user.email,
        }
      : null,
  };
}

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
  recurrenceRule: {
    select: {
      id: true,
      title: true,
      clientId: true,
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
    recurrenceRule: {
      id: string;
      title: string;
      clientId: string;
      owner: {
        deactivatedAt: Date | null;
        user: { name: string | null; email: string };
      };
    } | null;
    /** Null only for a notice about a rule (E08 S66). */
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
    } | null;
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
  // report-decided:<task>:<report time>: the decision is in the task's History.
  const reportTaskIds = rows.flatMap((row) =>
    row.event === "REPORT_DECIDED" && row.task ? [row.task.id] : [],
  );
  const [comments, approvals, decisions] = await Promise.all([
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
    reportTaskIds.length
      ? db.activityEntry.findMany({
          where: {
            workspaceId,
            entityType: "task",
            entityId: { in: reportTaskIds },
            field: DECISION_FIELD,
          },
          select: { entityId: true, oldValue: true, newValue: true },
        })
      : [],
  ]);
  const reportOf = (row: { task: { id: string } | null; dedupeKey: string }) => {
    const at = reportedAtOfKey(row.dedupeKey);
    for (const entry of decisions) {
      if (entry.entityId !== row.task?.id) continue;
      const stored = parseDecision(entry.oldValue, entry.newValue);
      if (
        stored &&
        stored.decision !== "cleared" &&
        stored.reportedAt.getTime() === at?.getTime()
      ) {
        return { decision: stored.decision, note: stored.note };
      }
    }
    return null;
  };
  return rows.flatMap((row) => {
    const { task, recurrenceRule: rule } = row;
    // A row about neither a task nor a rule has nothing to say, except a
    // template notice, which is about the workspace (E09 S71), and the day's
    // summary, whose key holds its counts (S140).
    if (
      !task &&
      !rule &&
      row.event !== "TEMPLATE_MODE" &&
      row.event !== "DAILY_DIGEST"
    ) {
      return [];
    }
    const source = row.dedupeKey.split(":")[1];
    const comment =
      row.event === "MENTIONED"
        ? comments.find((one) => one.id === source)
        : undefined;
    const status =
      row.event === "APPROVAL_DECIDED"
        ? approvals.find((one) => one.id === source)?.status
        : undefined;
    return [{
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
      task: task && {
        id: task.id,
        number: task.number,
        title: task.title,
        ownerId: task.ownerId,
        clientId: task.clientId,
        clientName: task.client?.name ?? null,
        watcherIds: task.watchers.map((watcher) => watcher.membershipId),
        ownerName: task.owner.deactivatedAt
          ? null
          : task.owner.user.name?.trim() || task.owner.user.email,
      },
      rule: rule && {
        id: rule.id,
        title: rule.title,
        clientId: rule.clientId,
        ownerName: rule.owner.user.name?.trim() || rule.owner.user.email,
        ownerDeactivated: rule.owner.deactivatedAt !== null,
      },
      comment: comment
        ? { body: comment.body, visibility: comment.visibility }
        : null,
      decision:
        status === "APPROVED" || status === "CHANGES_REQUESTED" ? status : null,
      report: row.event === "REPORT_DECIDED" ? reportOf(row) : null,
    }];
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
  parent: {
    select: { id: true, number: true, title: true, visibility: true },
  },
  inboundMessages: {
    where: { outcome: "CREATED" },
    select: { id: true },
    take: 1,
  },
  reportedDoneAt: true,
  reportedDoneVia: true,
  reportedDoneBy: { select: PERSON },
  _count: { select: { subtasks: true } },
  recurrenceRuleId: true,
  occurrenceDate: true,
  recurrenceRule: {
    select: { freq: true, interval: true, stoppedAt: true },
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
  sourceMessageId: true,
} satisfies Prisma.DeliverableSelect;

const DELIVERABLE_SOURCE = {
  sourceMessage: { select: { channel: true, body: true } },
} satisfies Prisma.DeliverableSelect;

function deliverableRecord<
  T extends {
    addedBy: Parameters<typeof asTaskPerson>[0];
    sourceMessage: { channel: "EMAIL" | "WHATSAPP"; body: string | null } | null;
  },
>({ addedBy, sourceMessage, ...row }: T) {
  return {
    ...row,
    addedBy: asTaskPerson(addedBy),
    sourceMessage: sourceMessage && {
      channel: sourceMessage.channel,
      kept: sourceMessage.body !== null,
    },
  };
}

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
  settledAt: true,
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
  settledAt: true,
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
    },
  },
} satisfies Prisma.ApprovalSelect;

type InboxRow = Prisma.ApprovalGetPayload<{ select: typeof INBOX_APPROVAL }>;

function asInbox(row: InboxRow, awaiting: boolean): InboxApproval {
  return {
    id: row.id,
    status: row.status,
    requestedAt: row.requestedAt,
    decidedAt: row.decidedAt,
    note: row.note,
    supersededByVersion: row.supersededByVersion,
    settledAt: row.settledAt,
    requestedBy: { name: row.requestedBy.user.name },
    decidedBy: row.decidedBy && {
      membershipId: row.decidedBy.id,
      name: row.decidedBy.user.name,
    },
    deliverable: row.deliverable,
    task: { ...row.task, awaiting },
  };
}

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
  parentId: true,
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

const RULE = {
  id: true,
  title: true,
  description: true,
  clientId: true,
  projectId: true,
  priority: true,
  visibility: true,
  ownerId: true,
  createdById: true,
  freq: true,
  interval: true,
  weekdays: true,
  dayOfMonth: true,
  startDate: true,
  endDate: true,
  stoppedAt: true,
  stoppedById: true,
  dueOffsetDays: true,
  checklist: true,
  nextOccurrence: true,
  createdAt: true,
} satisfies Prisma.RecurrenceRuleSelect;

// Fields are picked one by one, and workspaceId comes last.
function ruleData(rule: NewRule, workspaceId: string) {
  return {
    title: requireName(rule.title),
    description: rule.description,
    clientId: requireId(rule.clientId),
    projectId: rule.projectId === null ? null : requireId(rule.projectId),
    priority: rule.priority,
    visibility: rule.visibility,
    ownerId: requireId(rule.ownerId),
    createdById: requireId(rule.createdById),
    freq: rule.freq,
    interval: rule.interval,
    weekdays: rule.weekdays,
    dayOfMonth: rule.dayOfMonth,
    startDate: rule.startDate,
    endDate: rule.endDate,
    dueOffsetDays: rule.dueOffsetDays,
    checklist: rule.checklist,
    nextOccurrence: rule.nextOccurrence,
    workspaceId,
  };
}

// The fields an edit may change: never the client, creator or stop state.
function ruleChanges(rule: Partial<NewRule>) {
  return {
    ...(rule.title !== undefined && { title: requireName(rule.title) }),
    ...(rule.description !== undefined && { description: rule.description }),
    ...(rule.projectId !== undefined && {
      projectId: rule.projectId === null ? null : requireId(rule.projectId),
    }),
    ...(rule.priority !== undefined && { priority: rule.priority }),
    ...(rule.ownerId !== undefined && { ownerId: requireId(rule.ownerId) }),
    ...(rule.freq !== undefined && { freq: rule.freq }),
    ...(rule.interval !== undefined && { interval: rule.interval }),
    ...(rule.weekdays !== undefined && { weekdays: rule.weekdays }),
    ...(rule.dayOfMonth !== undefined && { dayOfMonth: rule.dayOfMonth }),
    ...(rule.startDate !== undefined && { startDate: rule.startDate }),
    ...(rule.endDate !== undefined && { endDate: rule.endDate }),
    ...(rule.dueOffsetDays !== undefined && { dueOffsetDays: rule.dueOffsetDays }),
    ...(rule.checklist !== undefined && { checklist: rule.checklist }),
    ...(rule.nextOccurrence !== undefined && { nextOccurrence: rule.nextOccurrence }),
  };
}

const CUSTOM_FIELD = {
  id: true,
  name: true,
  type: true,
  position: true,
  archivedAt: true,
  archivedById: true,
} satisfies Prisma.CustomFieldSelect;

const CUSTOM_FIELD_OPTION = {
  id: true,
  fieldId: true,
  name: true,
  position: true,
  retiredAt: true,
} satisfies Prisma.CustomFieldOptionSelect;

const CHECKLIST_ITEM = {
  id: true,
  text: true,
  done: true,
  position: true,
} satisfies Prisma.ChecklistItemSelect;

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
  parent: { select: { number: true } },
  recurrenceRuleId: true,
  recurrenceRule: {
    select: { freq: true, interval: true, stoppedAt: true },
  },
  inboundMessages: {
    where: { outcome: "CREATED" },
    select: { id: true },
    take: 1,
  },
  reportedDoneAt: true,
  reportedDoneVia: true,
  reportedDoneBy: { select: { user: { select: { name: true, email: true } } } },
} satisfies Prisma.TaskSelect;

const SUBTASK = {
  id: true,
  number: true,
  title: true,
  visibility: true,
  dueDate: true,
  version: true,
  statusChangedAt: true,
  ownerId: true,
  owner: { select: PERSON },
  status: { select: STATUS },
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
  sourceMessageId: true,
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
  _count,
  recurrenceRuleId,
  occurrenceDate,
  recurrenceRule,
  inboundMessages,
  reportedDoneAt,
  reportedDoneVia,
  reportedDoneBy,
  ...task
}: Prisma.TaskGetPayload<{ select: typeof TASK }>): TaskRecord => ({
  ...task,
  fromEmail: inboundMessages.length > 0,
  reportedDone:
    reportedDoneAt && reportedDoneBy
      ? {
          at: reportedDoneAt,
          by: asTaskPerson(reportedDoneBy),
          via: reportedDoneVia === "WHATSAPP" ? "WHATSAPP" : "EMAIL",
        }
      : null,
  subtaskCount: _count.subtasks,
  repeat:
    recurrenceRuleId && recurrenceRule
      ? {
          ruleId: recurrenceRuleId,
          freq: recurrenceRule.freq,
          interval: recurrenceRule.interval,
          stopped: recurrenceRule.stoppedAt !== null,
          occurrenceDate,
        }
      : null,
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
  | "recurring"
  | "customFields"
  | "statusChangedFrom"
  | "statusChangedBefore"
  | "updatedBefore"
  | "inGroup"
  | "inNumbers"
  | "fromEmail"
  | "needsTriage"
  | "reportedDone"
  | "notReportedBy"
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
  if (user.recurring !== undefined) {
    if (typeof user.recurring !== "boolean") throw new TypeError("Not a choice.");
    and.push({ recurrenceRuleId: user.recurring ? { not: null } : null });
  }
  if (user.customFields !== undefined) {
    if (!Array.isArray(user.customFields)) throw new TypeError("Not conditions.");
    for (const condition of user.customFields) and.push(customCondition(condition));
  }
  if (user.fromEmail !== undefined || user.needsTriage !== undefined) {
    if (
      (user.fromEmail !== undefined && typeof user.fromEmail !== "boolean") ||
      (user.needsTriage !== undefined && typeof user.needsTriage !== "boolean")
    ) {
      throw new TypeError("Not a choice.");
    }
    const made: Prisma.TaskWhereInput = {
      inboundMessages: { some: { outcome: "CREATED" } },
    };
    if (user.needsTriage) and.push(made, { clientId: null });
    else if (user.fromEmail) and.push(made);
  }
  if (user.reportedDone !== undefined) {
    if (typeof user.reportedDone !== "boolean") throw new TypeError("Not a choice.");
    if (user.reportedDone) and.push({ reportedDoneAt: { not: null } });
  }
  if (user.notReportedBy !== undefined) {
    // A task nobody reported has no reporter to leave out.
    and.push({
      OR: [{ reportedDoneById: null }, { reportedDoneById: { not: requireId(user.notReportedBy) } }],
    });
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

/** A Decimal as plain text without trailing zeros: "150000", "1250.5". */
function plainDecimal(value: Prisma.Decimal): string {
  return value.toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
}

const NUMBER_TEXT = /^-?\d{1,12}(\.\d{1,2})?$/;
const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/;

const decimalText = (value: unknown): string => {
  if (typeof value !== "string" || !NUMBER_TEXT.test(value)) {
    throw new TypeError("Not a number.");
  }
  return value;
};

const dayValue = (value: unknown): Date => {
  if (typeof value !== "string" || !DAY_TEXT.test(value)) {
    throw new TypeError("Not a day.");
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new TypeError("Not a day.");
  }
  return date;
};

// One custom field condition: the task holds a value for this field that
// matches. A value of another type never matches, as the column is null.
function customCondition(condition: CustomCondition): Prisma.TaskWhereInput {
  const fieldId = requireId(condition?.fieldId);
  let match: Prisma.CustomFieldValueWhereInput;
  switch (condition.kind) {
    case "text": {
      if (typeof condition.contains !== "string" || condition.contains === "") {
        throw new TypeError("Text is needed.");
      }
      // Prisma passes `contains` to LIKE as it is, so a typed % or _ would be a
      // wildcard: each is made a plain character with a backslash.
      match = {
        textValue: {
          contains: condition.contains.replace(/[\\%_]/g, "\\$&"),
          mode: "insensitive",
        },
      };
      break;
    }
    case "number": {
      match = {
        numberValue: {
          ...(condition.min !== undefined && { gte: decimalText(condition.min) }),
          ...(condition.max !== undefined && { lte: decimalText(condition.max) }),
          not: null,
        },
      };
      break;
    }
    case "date": {
      match = {
        dateValue: {
          ...(condition.from !== undefined && { gte: dayValue(condition.from) }),
          ...(condition.to !== undefined && { lte: dayValue(condition.to) }),
          not: null,
        },
      };
      break;
    }
    case "options": {
      match = { optionId: { in: requireIds(condition.optionIds) } };
      break;
    }
    default:
      throw new TypeError("Not a condition.");
  }
  return { customValues: { some: { fieldId, ...match } } };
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

/** The delegate of an exported table, for the few calls an export makes on every table. */
function exportDelegate(db: Delegates, model: keyof typeof EXPORT_READERS) {
  if (!Object.hasOwn(EXPORT_READERS, model)) {
    throw new TypeError("That table is not exported.");
  }
  return db[EXPORT_READERS[model]] as unknown as {
    findMany(args: unknown): Promise<Record<string, unknown>[]>;
    count(args: unknown): Promise<number>;
  };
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
      recurrenceRuleId:
        task.recurrenceRuleId == null ? null : requireId(task.recurrenceRuleId),
      occurrenceDate: task.occurrenceDate ?? null,
      parentId: task.parentId == null ? null : requireId(task.parentId),
      workspaceId,
    };
  }

  // How many subtasks each parent has and how many are Done (E08 S64): two
  // grouped reads for a whole page, never one per row.
  async function countSubtasks(parentIds: string[], sharedOnly: boolean) {
    const counts = new Map<string, { done: number; total: number }>();
    if (parentIds.length === 0) return counts;
    const where = {
      workspaceId,
      parentId: { in: requireIds(parentIds) },
      ...(sharedOnly && { visibility: "SHARED" as const }),
    };
    const [all, done] = await Promise.all([
      db.task.groupBy({ by: ["parentId"], where, _count: { _all: true } }),
      db.task.groupBy({
        by: ["parentId"],
        where: { ...where, status: { category: "DONE" } },
        _count: { _all: true },
      }),
    ]);
    const finished = new Map(done.map((row) => [row.parentId, row._count._all]));
    for (const row of all) {
      if (row.parentId === null) continue;
      counts.set(row.parentId, {
        done: finished.get(row.parentId) ?? 0,
        total: row._count._all,
      });
    }
    return counts;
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
        NOT: {
          AND: [
            { createdAt: fold.at },
            { field: { notIn: [fold.keep].flat() } },
          ],
        },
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
      update: ({ name, postApprovalStatusId, advancedMode }) =>
        orNotFound(
          db.workspace.update({
            where: { id: workspaceId },
            data: {
              name,
              advancedMode,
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
      async erasedIds() {
        const rows = await db.membership.findMany({
          where: { workspaceId, user: { is: { erasedAt: { not: null } } } },
          select: { id: true },
        });
        return new Set(rows.map((row) => row.id));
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
      async whatsappNumbers() {
        const rows = await db.membership.findMany({
          where: {
            workspaceId,
            deactivatedAt: null,
            role: { not: "CLIENT" },
            user: { phone: { not: null }, whatsappOptInAt: { not: null } },
          },
          select: {
            id: true,
            user: {
              select: {
                name: true,
                email: true,
                phone: true,
                whatsappOptInAt: true,
                whatsappOptOutAt: true,
                whatsappRepliesReviewedAt: true,
              },
            },
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        });
        return rows.flatMap(({ id, user }) =>
          mayWhatsApp(user)
            ? [
                {
                  id,
                  name: user.name,
                  email: user.email,
                  phone: user.phone!,
                  optInAt: user.whatsappOptInAt!,
                  reviewed: mayReadReplies(user),
                },
              ]
            : [],
        );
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
      async replaceLink(id, { from, to, invitedById }) {
        const { count } = await db.invitation.updateMany({
          where: {
            id: requireId(id),
            workspaceId,
            acceptedAt: null,
            tokenHash: requireId(from),
          },
          data: {
            invitedById: requireId(invitedById),
            tokenHash: to,
            emailFailed: false,
          },
        });
        return count > 0;
      },
      async hasLink(id, tokenHash) {
        const found = await db.invitation.count({
          where: {
            id: requireId(id),
            workspaceId,
            acceptedAt: null,
            tokenHash: requireId(tokenHash),
          },
        });
        return found > 0;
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
      async hold(id) {
        const where = { id: requireId(id), workspaceId };
        const { updatedAt } = await orNotFound(
          db.clientCompany.findUnique({ where, select: { updatedAt: true } }),
        );
        // Its own timestamp again: a lock, not a change.
        await db.clientCompany.updateMany({ where, data: { updatedAt } });
        return getClient(id);
      },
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
        const rows = await db.task.findMany({
          where: { workspaceId, statusId: requireId(statusId) },
          select: { id: true, version: true, reportedDoneAt: true },
          orderBy: { number: "asc" },
        });
        return rows.map(({ reportedDoneAt, ...row }) => ({
          ...row,
          reported: reportedDoneAt !== null,
        }));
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
      async findById(id) {
        if (!isUsableId(id)) return null;
        return db.task.findFirst({
          where: { workspaceId, id },
          select: TASK_ROW,
        });
      },
      async subtasksOf(parentId, { sharedOnly = false } = {}) {
        const rows = await db.task.findMany({
          where: {
            workspaceId,
            parentId: requireId(parentId),
            ...(sharedOnly && { visibility: "SHARED" as const }),
          },
          select: SUBTASK,
          orderBy: [{ number: "asc" }],
        });
        return rows.map(({ owner, ...row }) => ({
          ...row,
          owner: asTaskPerson(owner),
        }));
      },
      async subtaskCounts(parentIds, { sharedOnly = false } = {}) {
        return countSubtasks(parentIds, sharedOnly);
      },
      async sharedSubtasksOf(clientId, parentNumber) {
        if (!isTaskNumber(parentNumber)) return [];
        return db.task.findMany({
          where: {
            workspaceId,
            clientId: requireId(clientId),
            visibility: "SHARED",
            parent: {
              is: {
                number: parentNumber,
                clientId: requireId(clientId),
                visibility: "SHARED",
              },
            },
          },
          select: {
            number: true,
            title: true,
            dueDate: true,
            status: { select: { name: true, category: true, role: true } },
          },
          orderBy: [{ number: "asc" }],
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
            id: true,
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
        // One read for the whole page, never one per row (E08 S63).
        const counts = new Map<string, { done: number; total: number }>();
        if (rows.length > 0) {
          const grouped = await db.checklistItem.groupBy({
            by: ["taskId", "done"],
            where: { workspaceId, taskId: { in: rows.map(({ id }) => id) } },
            _count: { _all: true },
          });
          for (const { taskId, done, _count } of grouped) {
            const seen = counts.get(taskId) ?? { done: 0, total: 0 };
            seen.total += _count._all;
            if (done) seen.done += _count._all;
            counts.set(taskId, seen);
          }
        }
        // And one for the subtasks of the page's parents (E08 S64).
        const subtasks = await countSubtasks(rows.map(({ id }) => id), false);
        return rows.map(
          ({
            id,
            owner,
            assignedBy,
            watchers,
            deliverables,
            tags,
            parent,
            recurrenceRuleId,
            recurrenceRule,
            inboundMessages,
            reportedDoneAt,
            reportedDoneVia,
            reportedDoneBy,
            ...row
          }) => ({
            ...row,
            ...(inboundMessages.length > 0
              ? { email: { triage: row.client === null } }
              : {}),
            ...(reportedDoneAt && reportedDoneBy
              ? {
                  reportedDone: {
                    at: reportedDoneAt,
                    by: reportedDoneBy.user.name ?? reportedDoneBy.user.email,
                    via: reportedDoneVia === "WHATSAPP" ? ("WHATSAPP" as const) : ("EMAIL" as const),
                  },
                }
              : {}),
            ...(recurrenceRuleId && recurrenceRule
              ? {
                  repeat: {
                    ruleId: recurrenceRuleId,
                    freq: recurrenceRule.freq,
                    interval: recurrenceRule.interval,
                    stopped: recurrenceRule.stoppedAt !== null,
                  },
                }
              : {}),
            tags: tags.map(({ tag }) => tag.name),
            hasDeliverable: deliverables.length > 0,
            owner: owner.user,
            assignedBy: assignedBy.user,
            watching: watchers.length > 0,
            ...(counts.has(id) ? { checklist: counts.get(id) } : {}),
            ...(parent ? { parentNumber: parent.number } : {}),
            ...(subtasks.has(id) ? { subtasks: subtasks.get(id) } : {}),
          }),
        );
      },
      async exportRows(filter, { latestFirst, after, take }) {
        if (!Number.isInteger(take) || take < 1 || take > 1000) {
          throw new RangeError("Not a usable page size.");
        }
        const direction = latestFirst ? "desc" : "asc";
        const beyond = latestFirst ? "lt" : "gt";
        // Strictly after `after` in (due date, undated last, number): the same
        // order `page` lists in, so a page is never skipped or repeated.
        const keyset: Prisma.TaskWhereInput[] =
          after === null
            ? []
            : after.dueDate === null
              ? [{ dueDate: null, number: { [beyond]: after.number } }]
              : [
                  {
                    OR: [
                      { dueDate: { [beyond]: after.dueDate } },
                      { dueDate: after.dueDate, number: { [beyond]: after.number } },
                      { dueDate: null },
                    ],
                  },
                ];
        const rows = await db.task.findMany({
          where: { workspaceId, AND: [taskWhere(filter), ...keyset] },
          select: {
            number: true,
            title: true,
            priority: true,
            visibility: true,
            approvalState: true,
            startDate: true,
            dueDate: true,
            owner: { select: { user: { select: { name: true, email: true } } } },
            status: { select: { name: true } },
            client: { select: { name: true } },
            project: { select: { name: true } },
            tags: {
              select: { tag: { select: { name: true } } },
              orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            },
          },
          orderBy: [
            { dueDate: { sort: direction, nulls: "last" } },
            { number: direction },
          ],
          take,
        });
        return rows.map(({ owner, tags, ...row }) => ({
          ...row,
          owner: owner.user,
          tags: tags.map(({ tag }) => tag.name),
        }));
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
      async setClient(id, version, clientId, owner) {
        if (!Number.isInteger(version)) return false;
        const { count } = await orRefused(
          db.task.updateMany({
            where: { id: requireId(id), workspaceId, version, clientId: null },
            data: {
              clientId: requireId(clientId),
              version: version + 1,
              ...(owner && {
                ownerId: requireId(owner.ownerId),
                assignedById: requireId(owner.assignedById),
              }),
            },
          }),
        );
        return count > 0;
      },
      async reportDone(id, membershipId, at, via = "EMAIL") {
        const { count } = await orRefused(
          db.task.updateMany({
            where: { id: requireId(id), workspaceId, reportedDoneAt: null },
            data: {
              reportedDoneAt: at,
              reportedDoneById: requireId(membershipId),
              reportedDoneVia: via === "WHATSAPP" ? "WHATSAPP" : "EMAIL",
            },
          }),
        );
        return count > 0;
      },
      async report(id) {
        const row = await db.task.findFirst({
          where: { id: requireId(id), workspaceId, reportedDoneAt: { not: null } },
          select: { reportedDoneAt: true, reportedDoneById: true },
        });
        return row?.reportedDoneAt && row.reportedDoneById
          ? { at: row.reportedDoneAt, byId: row.reportedDoneById }
          : null;
      },
      async clearReport(id, at) {
        if (!(at instanceof Date) || Number.isNaN(at.getTime())) {
          throw new TypeError("Not a time.");
        }
        const { count } = await orRefused(
          db.task.updateMany({
            where: { id: requireId(id), workspaceId, reportedDoneAt: at },
            data: { reportedDoneAt: null, reportedDoneById: null, reportedDoneVia: null },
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
    recurrence: {
      async create(rule) {
        return orRefused(
          db.recurrenceRule.create({
            data: ruleData(rule, workspaceId),
            select: RULE,
          }),
        );
      },
      get: (id) =>
        db.recurrenceRule.findFirst({
          where: { workspaceId, id: requireId(id) },
          select: RULE,
        }),
      list: () =>
        db.recurrenceRule.findMany({
          where: { workspaceId },
          select: RULE,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        }),
      count: () => db.recurrenceRule.count({ where: { workspaceId } }),
      due: (day, take) =>
        db.recurrenceRule.findMany({
          where: {
            workspaceId,
            stoppedAt: null,
            nextOccurrence: { lte: day },
          },
          select: RULE,
          orderBy: [{ nextOccurrence: "asc" }, { id: "asc" }],
          take,
        }),
      async update(id, rule) {
        const { count } = await orRefused(
          db.recurrenceRule.updateMany({
            where: { workspaceId, id: requireId(id), stoppedAt: null },
            data: { ...ruleChanges(rule), workspaceId },
          }),
        );
        return count > 0;
      },
      async setNext(id, next) {
        await db.recurrenceRule.updateMany({
          where: { workspaceId, id: requireId(id) },
          data: { nextOccurrence: next },
        });
      },
      async stop(id, byId, now) {
        const { count } = await db.recurrenceRule.updateMany({
          where: { workspaceId, id: requireId(id), stoppedAt: null },
          data: {
            stoppedAt: now,
            stoppedById: requireId(byId),
            nextOccurrence: null,
          },
        });
        return count > 0;
      },
      async hasTask(ruleId, day) {
        return (
          (await db.task.count({
            where: {
              workspaceId,
              recurrenceRuleId: requireId(ruleId),
              occurrenceDate: day,
            },
          })) > 0
        );
      },
      async addRun(ruleId, run) {
        // A task made later the same day (the owner was fixed) replaces that
        // day's "skipped" line, so the history ends on what happened.
        if (run.kind !== "SKIPPED") {
          await db.recurrenceRun.deleteMany({
            where: {
              workspaceId,
              ruleId: requireId(ruleId),
              runDay: run.runDay,
              kind: "SKIPPED",
            },
          });
        }
        const { count } = await orRefused(
          db.recurrenceRun.createMany({
            data: [
              {
                workspaceId,
                ruleId: requireId(ruleId),
                runDay: run.runDay,
                kind: run.kind,
                retry: run.retry === true,
                occurrenceDate: run.occurrenceDate,
                taskId: run.taskId === null ? null : requireId(run.taskId),
                ownerName: run.ownerName,
                skippedCount: run.skippedCount,
                skippedDates: run.skippedDates,
              },
            ],
            skipDuplicates: true,
          }),
        );
        return count > 0;
      },
      async runs(ruleId, take) {
        const rows = await db.recurrenceRun.findMany({
          where: { workspaceId, ruleId: requireId(ruleId) },
          select: {
            id: true,
            runDay: true,
            kind: true,
            retry: true,
            occurrenceDate: true,
            taskId: true,
            ownerName: true,
            skippedCount: true,
            skippedDates: true,
            createdAt: true,
            task: { select: { number: true } },
          },
          orderBy: [{ runDay: "desc" }, { id: "desc" }],
          take,
        });
        return rows.map(({ task, ...row }) => ({
          ...row,
          taskNumber: task?.number ?? null,
        }));
      },
      async lastRunKind(ruleId, day) {
        const row = await db.recurrenceRun.findFirst({
          where: { workspaceId, ruleId: requireId(ruleId), runDay: { lt: day } },
          select: { kind: true },
          orderBy: [{ runDay: "desc" }],
        });
        return row?.kind ?? null;
      },
      taskCount: (ruleId) =>
        db.task.count({
          where: { workspaceId, recurrenceRuleId: requireId(ruleId) },
        }),
      async taskCounts() {
        const grouped = await db.task.groupBy({
          by: ["recurrenceRuleId"],
          where: { workspaceId, recurrenceRuleId: { not: null } },
          _count: { _all: true },
        });
        return new Map(
          grouped.flatMap(({ recurrenceRuleId, _count }) =>
            recurrenceRuleId ? [[recurrenceRuleId, _count._all] as const] : [],
          ),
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
      async customFilterQueries() {
        const rows = await db.savedView.findMany({
          where: {
            workspaceId,
            OR: [{ query: { startsWith: "cf." } }, { query: { contains: "&cf." } }],
          },
          select: { query: true },
          take: 5000,
        });
        return rows.map((row) => row.query);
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
    modeNotices: {
      async createFor(membershipIds, { templateId, templateName, fieldCount }) {
        if (membershipIds.length === 0) return;
        await orRefused(
          db.modeNotice.createMany({
            data: membershipIds.map((membershipId) => ({
              workspaceId,
              membershipId: requireId(membershipId),
              templateId: requireName(templateId),
              templateName: requireName(templateName),
              fieldCount,
            })),
          }),
        );
      },
      latestFor: (membershipId) =>
        db.modeNotice.findFirst({
          where: {
            workspaceId,
            membershipId: requireId(membershipId),
            dismissedAt: null,
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: {
            id: true,
            templateId: true,
            templateName: true,
            fieldCount: true,
            createdAt: true,
          },
        }),
      async dismiss(id, membershipId, now) {
        const where = {
          workspaceId,
          id: requireId(id),
          membershipId: requireId(membershipId),
        };
        // The first dismissal is the one kept.
        await db.modeNotice.updateMany({
          where: { ...where, dismissedAt: null },
          data: { dismissedAt: now },
        });
        return (await db.modeNotice.count({ where })) > 0;
      },
    },
    captureAddresses: {
      list: () =>
        db.captureAddress.findMany({
          where: { workspaceId },
          // The workspace address (no project) is first.
          orderBy: [{ projectId: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }, { id: "asc" }],
          select: CAPTURE_ADDRESS,
        }),
      async ensureWorkspace(token) {
        const find = () =>
          db.captureAddress.findFirst({
            where: { workspaceId, projectId: null },
            select: CAPTURE_ADDRESS,
          });
        const here = await find();
        if (here) return here;
        try {
          return await db.captureAddress.create({
            data: { workspaceId, token: requireName(token) },
            select: CAPTURE_ADDRESS,
          });
        } catch (error) {
          // Made meanwhile by another request: the partial unique index.
          if (hasCode(error, "P2002")) {
            const now = await find();
            if (now) return now;
          }
          throw error;
        }
      },
      createForProject: (projectId, token) =>
        orRefused(
          db.captureAddress.create({
            data: {
              workspaceId,
              projectId: requireId(projectId),
              token: requireName(token),
            },
            select: CAPTURE_ADDRESS,
          }),
        ),
      get: (id) =>
        db.captureAddress.findFirst({
          where: { workspaceId, id: requireId(id) },
          select: CAPTURE_ADDRESS,
        }),
      async setActive(id, active) {
        const { count } = await db.captureAddress.updateMany({
          where: { workspaceId, id: requireId(id) },
          data: { active },
        });
        return count > 0;
      },
      async rotate(id, token, now) {
        const { count } = await orRefused(
          db.captureAddress.updateMany({
            where: { workspaceId, id: requireId(id) },
            data: { token: requireName(token), rotatedAt: now },
          }),
        );
        return count > 0;
      },
    },
    allowedSenders: {
      async list() {
        const rows = await db.allowedSender.findMany({
          where: { workspaceId },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: ALLOWED_SENDER,
        });
        return rows.map(toAllowedSender);
      },
      async add(kind, value, { clientId, membershipId }) {
        const row = await orRefused(
          db.allowedSender.create({
            data: {
              workspaceId,
              kind,
              value: requireName(value),
              clientId: clientId == null ? null : requireId(clientId),
              membershipId: membershipId == null ? null : requireId(membershipId),
            },
            select: ALLOWED_SENDER,
          }),
        );
        return toAllowedSender(row);
      },
      async remove(id) {
        const { count } = await db.allowedSender.deleteMany({
          where: { workspaceId, id: requireId(id) },
        });
        return count > 0;
      },
      async match(email, domain) {
        const rows = await db.allowedSender.findMany({
          where: {
            workspaceId,
            OR: [
              { kind: "EMAIL", value: requireName(email) },
              { kind: "DOMAIN", value: requireName(domain) },
            ],
          },
          select: ALLOWED_SENDER,
        });
        // The exact address wins over its domain.
        const row = rows.find((r) => r.kind === "EMAIL") ?? rows[0];
        return row ? toAllowedSender(row) : null;
      },
    },
    inboundMessages: {
      async record(input) {
        try {
          const row = await db.inboundMessage.create({
            data: { workspaceId, ...input },
            select: { id: true },
          });
          return { id: row.id };
        } catch (error) {
          if (hasCode(error, "P2002")) return null;
          throw error;
        }
      },
      async markCreated(id, input) {
        const { count } = await orRefused(
          db.inboundMessage.updateMany({
            where: {
              workspaceId,
              id: requireId(id),
              outcome: "UNMATCHED",
              taskId: null,
            },
            data: {
              outcome: "CREATED",
              reason: null,
              taskId: requireId(input.taskId),
              subject: input.subject,
              body: input.body,
              sender: input.sender,
              attachmentCount: input.attachmentCount,
              skippedFiles: input.skippedFiles,
            },
          }),
        );
        return count > 0;
      },
      async markReply(id, input) {
        const { count } = await orRefused(
          db.inboundMessage.updateMany({
            where: {
              workspaceId,
              id: requireId(id),
              outcome: "UNMATCHED",
              taskId: null,
            },
            data: {
              outcome: input.outcome,
              reason: requireName(input.reason),
              taskId: requireId(input.taskId),
              subject: input.subject,
              body: input.body,
              sender: input.sender,
              attachmentCount: input.attachmentCount,
              skippedFiles: input.skippedFiles,
            },
          }),
        );
        return count > 0;
      },
      async repliesOf(taskId, ids) {
        if (ids.length === 0) return [];
        const rows = await db.inboundMessage.findMany({
          where: {
            workspaceId,
            taskId: requireId(taskId),
            id: { in: ids.map(requireId) },
            outcome: { in: ["UPDATED", "REPORTED", "UNMATCHED"] },
          },
          select: {
            id: true,
            taskId: true,
            channel: true,
            receivedAt: true,
            subject: true,
            body: true,
            sender: true,
            reason: true,
          },
        });
        return rows.flatMap(({ taskId: task, ...row }) =>
          task === null ? [] : [{ ...row, taskId: task }],
        );
      },
      async pruneText(before) {
        const { count } = await db.inboundMessage.updateMany({
          where: {
            workspaceId,
            taskId: { not: null },
            outcome: { in: ["UPDATED", "REPORTED", "UNMATCHED"] },
            receivedAt: { lt: before },
            OR: [{ body: { not: null } }, { subject: { not: null } }],
          },
          data: { subject: null, body: null },
        });
        return count;
      },
      async threadTask(ids) {
        if (ids.length === 0) return null;
        const rows = await db.inboundMessage.findMany({
          where: {
            workspaceId,
            externalId: { in: ids },
            taskId: { not: null },
          },
          orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
          take: 1,
          select: { taskId: true },
        });
        return rows[0]?.taskId ?? null;
      },
      async setReason(id, reason) {
        await db.inboundMessage.updateMany({
          where: { workspaceId, id: requireId(id), outcome: "UNMATCHED", taskId: null },
          data: { reason: requireName(reason) },
        });
      },
      async createdTask(taskId) {
        const row = await db.inboundMessage.findFirst({
          where: { workspaceId, taskId: requireId(taskId), outcome: "CREATED" },
          select: {
            id: true,
            receivedAt: true,
            subject: true,
            body: true,
            sender: true,
            attachmentCount: true,
            skippedFiles: true,
            address: { select: { project: { select: { name: true } } } },
          },
        });
        if (!row) return null;
        const { address, ...rest } = row;
        return {
          ...rest,
          address: address && { projectName: address.project?.name ?? null },
        };
      },
      countProcessed: (since, senderHash) =>
        db.inboundMessage.count({
          where: {
            workspaceId,
            receivedAt: { gte: since },
            outcome: { in: ["UNMATCHED", "CREATED", "UPDATED", "REPORTED"] },
            ...(senderHash ? { senderHash } : {}),
          },
        }),
      async prune(before) {
        const { count } = await db.inboundMessage.deleteMany({
          where: {
            workspaceId,
            outcome: { in: UNMATCHED_OUTCOMES },
            taskId: null,
            receivedAt: { lt: before },
          },
        });
        return count;
      },
      async listUnmatched(since, take) {
        const where = {
          workspaceId,
          outcome: { in: UNMATCHED_OUTCOMES },
          receivedAt: { gte: since },
        };
        const [rows, total] = await Promise.all([
          db.inboundMessage.findMany({
            where,
            orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
            take,
            select: {
              id: true,
              receivedAt: true,
              senderHash: true,
              outcome: true,
              reason: true,
              addressId: true,
              channel: true,
              task: { select: { number: true } },
            },
          }),
          db.inboundMessage.count({ where }),
        ]);
        return {
          rows: rows.map(({ task, ...row }) => ({
            ...row,
            taskNumber: task?.number ?? null,
            outcome: row.outcome as UnmatchedMessageRecord["outcome"],
          })),
          total,
        };
      },
    },
    exports: {
      latest() {
        return db.workspaceExport.findFirst({
          where: { workspaceId },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: EXPORT_RECORD,
        }) as Promise<WorkspaceExportRecord | null>;
      },
      get(id) {
        return db.workspaceExport.findFirst({
          where: { workspaceId, id: requireId(id) },
          select: EXPORT_RECORD,
        }) as Promise<WorkspaceExportRecord | null>;
      },
      live() {
        return db.workspaceExport.findFirst({
          where: { workspaceId, status: { in: ["PREPARING", "READY"] } },
          select: EXPORT_RECORD,
        }) as Promise<WorkspaceExportRecord | null>;
      },
      async begin(requestedById) {
        return (await orRefused(
          db.workspaceExport.create({
            data: { workspaceId, requestedById: requireId(requestedById) },
            select: EXPORT_RECORD,
          }),
        )) as WorkspaceExportRecord;
      },
      async retire(id) {
        const where = { workspaceId, id: requireId(id), status: "READY" as const };
        const row = await db.workspaceExport.findFirst({ where, select: { storageKey: true } });
        if (!row) return null;
        const { count } = await db.workspaceExport.updateMany({
          where,
          data: { status: "EXPIRED" },
        });
        return count === 1 ? { storageKey: row.storageKey } : null;
      },
      async expireDue(id, now) {
        const where = {
          workspaceId,
          id: requireId(id),
          status: "READY" as const,
          expiresAt: { lte: now },
        };
        const row = await db.workspaceExport.findFirst({ where, select: { storageKey: true } });
        if (!row) return null;
        const { count } = await db.workspaceExport.updateMany({
          where,
          data: { status: "EXPIRED" },
        });
        return count === 1 ? { storageKey: row.storageKey } : null;
      },
      async progress(id, state) {
        await db.workspaceExport.updateMany({
          where: { workspaceId, id: requireId(id), status: "PREPARING" },
          data: {
            step: state.step,
            progress: Math.max(0, Math.min(100, Math.round(state.progress))),
            filesDone: state.filesDone,
            filesTotal: state.filesTotal,
          },
        });
      },
      async finish(id, result) {
        const { count } = await db.workspaceExport.updateMany({
          where: { workspaceId, id: requireId(id), status: "PREPARING" },
          data: {
            status: "READY",
            step: "packing",
            progress: 100,
            fileName: result.fileName,
            size: result.size,
            storageKey: result.storageKey,
            tableCount: result.tableCount,
            recordCount: result.recordCount,
            fileCount: result.fileCount,
            finishedAt: result.finishedAt,
            expiresAt: result.expiresAt,
          },
        });
        return count === 1;
      },
      async fail(id, failure, now) {
        const { count } = await db.workspaceExport.updateMany({
          where: { workspaceId, id: requireId(id), status: "PREPARING" },
          data: { status: "FAILED", failure, finishedAt: now },
        });
        return count === 1;
      },
      async page(model, afterId, take) {
        const delegate = exportDelegate(db, model);
        if (model === "Workspace") {
          if (afterId) return [];
          return delegate.findMany({ where: { id: workspaceId }, take });
        }
        return delegate.findMany({
          where: { workspaceId, ...(afterId ? { id: { gt: requireId(afterId) } } : {}) },
          orderBy: { id: "asc" },
          take,
          ...(model === "Membership"
            ? { include: { user: { select: { name: true, email: true, phone: true } } } }
            : {}),
        });
      },
      count(model) {
        const delegate = exportDelegate(db, model);
        return delegate.count({ where: model === "Workspace" ? { id: workspaceId } : { workspaceId } });
      },
      async files(afterId, take) {
        const rows = await db.deliverable.findMany({
          where: {
            workspaceId,
            kind: "FILE",
            storageKey: { not: null },
            ...(afterId ? { id: { gt: requireId(afterId) } } : {}),
          },
          orderBy: { id: "asc" },
          take,
          select: { id: true, fileName: true, storageKey: true },
        });
        return rows.map((row) => ({
          id: row.id,
          fileName: row.fileName ?? "file",
          storageKey: row.storageKey as string,
        }));
      },
      fileCount() {
        return db.deliverable.count({
          where: { workspaceId, kind: "FILE", storageKey: { not: null } },
        });
      },
    },
    dataRequests: {
      list() {
        return db.dataRequest.findMany({
          where: { workspaceId },
          orderBy: [{ createdAt: "desc" }, { number: "desc" }],
          select: DATA_REQUEST,
        }) as Promise<DataRequestRecord[]>;
      },
      get(id) {
        return db.dataRequest.findFirst({
          where: { workspaceId, id: requireId(id) },
          select: DATA_REQUEST,
        }) as Promise<DataRequestRecord | null>;
      },
      async subjects() {
        const [members, invited] = await Promise.all([
          db.membership.findMany({
            where: { workspaceId },
            select: {
              id: true,
              role: true,
              clientId: true,
              deactivatedAt: true,
              user: { select: { name: true, email: true, erasedAt: true } },
            },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          }),
          db.invitation.findMany({
            where: { workspaceId, acceptedAt: null },
            select: { id: true, role: true, clientId: true, email: true },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          }),
        ]);
        return [
          ...members.map(
            ({ user, ...member }): DataSubject => ({
              kind: "member",
              ...member,
              name: user.name,
              email: user.email,
              erased: user.erasedAt !== null,
            }),
          ),
          ...invited.map(
            (invitation): DataSubject => ({
              kind: "invited",
              ...invitation,
              name: null,
              deactivatedAt: null,
              erased: false,
            }),
          ),
        ];
      },
      async subject(kind, id) {
        if (kind === "invited") {
          const found = await db.invitation.findFirst({
            where: { workspaceId, id: requireId(id), acceptedAt: null },
            select: { id: true, role: true, clientId: true, email: true },
          });
          return (
            found && {
              kind: "invited",
              ...found,
              name: null,
              deactivatedAt: null,
              erased: false,
            }
          );
        }
        const found = await db.membership.findFirst({
          where: { workspaceId, id: requireId(id) },
          select: {
            id: true,
            role: true,
            clientId: true,
            deactivatedAt: true,
            user: { select: { name: true, email: true, erasedAt: true } },
          },
        });
        if (!found) return null;
        const { user, ...member } = found;
        return {
          kind: "member",
          ...member,
          name: user.name,
          email: user.email,
          erased: user.erasedAt !== null,
        };
      },
      async begin({ kind, requestedById, subject }) {
        const { _max } = await db.dataRequest.aggregate({
          where: { workspaceId },
          _max: { number: true },
        });
        const member = subject.kind === "member";
        return (await orRefused(
          db.dataRequest.create({
            data: {
              number: (_max.number ?? 0) + 1,
              kind,
              requestedById: requireId(requestedById),
              subjectMembershipId: member ? requireId(subject.id) : null,
              subjectInvitationId: member ? null : requireId(subject.id),
              subjectRole: subject.role,
              workspaceId,
            },
            select: DATA_REQUEST,
          }),
        )) as DataRequestRecord;
      },
      async progress(id, state) {
        await db.dataRequest.updateMany({
          where: { workspaceId, id: requireId(id), status: "PREPARING" },
          data: {
            step: state.step,
            progress: Math.max(0, Math.min(100, Math.round(state.progress))),
          },
        });
      },
      async finish(id, result) {
        const { count } = await db.dataRequest.updateMany({
          where: { workspaceId, id: requireId(id), kind: "ACCESS", status: "PREPARING" },
          data: {
            status: "READY",
            step: "packing",
            progress: 100,
            fileName: result.fileName,
            size: result.size,
            storageKey: result.storageKey,
            tableCount: result.tableCount,
            recordCount: result.recordCount,
            finishedAt: result.finishedAt,
            expiresAt: result.expiresAt,
          },
        });
        return count === 1;
      },
      async fail(id, failure, now) {
        const { count } = await db.dataRequest.updateMany({
          where: { workspaceId, id: requireId(id), status: "PREPARING" },
          data: { status: "FAILED", failure, finishedAt: now },
        });
        return count === 1;
      },
      async retry(id) {
        const { count } = await db.dataRequest.updateMany({
          where: { workspaceId, id: requireId(id), status: "FAILED" },
          data: {
            status: "PREPARING",
            failure: null,
            finishedAt: null,
            step: "gathering",
            progress: 0,
          },
        });
        return count === 1;
      },
      async expireDue(id, now) {
        const where = {
          workspaceId,
          id: requireId(id),
          status: "READY" as const,
          expiresAt: { lte: now },
        };
        const row = await db.dataRequest.findFirst({ where, select: { storageKey: true } });
        if (!row) return null;
        const { count } = await db.dataRequest.updateMany({
          where,
          data: { status: "EXPIRED" },
        });
        return count === 1 ? { storageKey: row.storageKey } : null;
      },
    },
    imports: {
      async repeatsOf(fileSha256) {
        const where = { workspaceId, fileSha256: requireName(fileSha256) };
        const [times, latest] = await Promise.all([
          db.importBatch.count({ where }),
          db.importBatch.findFirst({
            where,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: { createdAt: true },
          }),
        ]);
        return { times, lastAt: latest?.createdAt ?? null };
      },
      async batchesBy(membershipId, since) {
        return db.importBatch.count({
          where: {
            workspaceId,
            createdById: requireId(membershipId),
            createdAt: { gt: since },
          },
        });
      },
      async createBatch(batch, rows) {
        const created = await orRefused(
          db.importBatch.create({
            data: {
              workspaceId,
              createdById: requireId(batch.createdById),
              fileName: requireName(batch.fileName),
              fileSha256: requireName(batch.fileSha256),
              fileSize: batch.fileSize,
              fileKind: batch.fileKind,
              sheetName: batch.sheetName,
              headers: batch.headers,
              rowCount: batch.rowCount,
              columnCount: batch.columnCount,
            },
            select: { id: true },
          }),
        );
        // In pieces, so that one statement never holds the whole file.
        for (let from = 0; from < rows.length; from += 500) {
          await orRefused(
            db.importRow.createMany({
              data: rows.slice(from, from + 500).map((row) => ({
                workspaceId,
                batchId: created.id,
                rowNumber: row.rowNumber,
                cells: row.cells,
              })),
            }),
          );
        }
        return created.id;
      },
      async batch(id) {
        if (!isUsableId(id)) return null;
        return db.importBatch.findFirst({
          where: { workspaceId, id },
          select: {
            id: true,
            createdById: true,
            fileName: true,
            fileSha256: true,
            fileSize: true,
            fileKind: true,
            sheetName: true,
            headers: true,
            rowCount: true,
            columnCount: true,
            status: true,
            createdAt: true,
            mapping: true,
            dateOrder: true,
            fixes: true,
            mappedAt: true,
            mappedById: true,
            startedById: true,
            startedAt: true,
            finishedAt: true,
            runNo: true,
            stoppedReason: true,
          },
        }) as Promise<ImportBatchRecord | null>;
      },
      async saveMapping(id, save) {
        const batchId = requireId(id);
        const { count } = await db.importBatch.updateMany({
          where: { workspaceId, id: batchId, status: { in: ["UPLOADED", "MAPPED"] } },
          data: {
            status: "MAPPED",
            mapping: save.mapping,
            dateOrder: save.dateOrder,
            fixes: save.fixes,
            mappedAt: save.mappedAt,
            mappedById: requireId(save.mappedById),
          },
        });
        if (count === 0) return false;
        const where = { workspaceId, batchId };
        await db.importRow.updateMany({
          where,
          data: { status: "PENDING", reason: null },
        });
        // One statement for each distinct reason, not one for each row.
        const groups = new Map<string, { skipped: boolean; reason: string | null; numbers: number[] }>();
        for (const row of save.rows) {
          if (!row.skipped && row.reason === null) continue;
          const key = `${row.skipped}\t${row.reason ?? ""}`;
          const group = groups.get(key) ?? { skipped: row.skipped, reason: row.reason, numbers: [] };
          group.numbers.push(row.rowNumber);
          groups.set(key, group);
        }
        for (const group of groups.values()) {
          await db.importRow.updateMany({
            where: { ...where, rowNumber: { in: group.numbers } },
            data: { status: group.skipped ? "SKIPPED" : "PENDING", reason: group.reason },
          });
        }
        return true;
      },
      async start(id, startedById, now) {
        const { count } = await db.importBatch.updateMany({
          where: { workspaceId, id: requireId(id), status: "MAPPED" },
          data: {
            status: "RUNNING",
            startedById: requireId(startedById),
            startedAt: now,
            finishedAt: null,
            runNo: 1,
            stoppedReason: null,
          },
        });
        return count === 1;
      },
      async resume(id, runNo, startedById) {
        const { count } = await db.importBatch.updateMany({
          where: { workspaceId, id: requireId(id), status: "RUNNING", runNo },
          data: { runNo: runNo + 1, startedById: requireId(startedById), stoppedReason: null },
        });
        return count === 1;
      },
      async stop(id, runNo, reason) {
        await db.importBatch.updateMany({
          where: { workspaceId, id: requireId(id), status: "RUNNING", runNo },
          data: { stoppedReason: reason },
        });
      },
      async finish(id, now) {
        const { count } = await db.importBatch.updateMany({
          where: { workspaceId, id: requireId(id), status: "RUNNING" },
          data: { status: "DONE", finishedAt: now },
        });
        return count === 1;
      },
      pendingRows: (batchId, take) =>
        db.importRow.findMany({
          where: { workspaceId, batchId: requireId(batchId), status: "PENDING", taskId: null },
          orderBy: { rowNumber: "asc" },
          take,
          select: { rowNumber: true, cells: true, status: true, taskId: true, reason: true },
        }),
      async settleRows(batchId, results) {
        const where = { workspaceId, batchId: requireId(batchId), status: "PENDING" as const };
        const rejected = new Map<string, { status: "SKIPPED" | "FAILED"; reason: string; numbers: number[] }>();
        for (const result of results) {
          if (!("taskId" in result)) {
            const key = `${result.status}\t${result.reason}`;
            const group = rejected.get(key) ?? { status: result.status, reason: result.reason, numbers: [] };
            group.numbers.push(result.rowNumber);
            rejected.set(key, group);
          } else {
            await db.importRow.updateMany({
              where: { ...where, rowNumber: result.rowNumber },
              data: { status: result.status, taskId: requireId(result.taskId), reason: result.reason },
            });
          }
        }
        for (const group of rejected.values()) {
          await db.importRow.updateMany({
            where: { ...where, rowNumber: { in: group.numbers } },
            data: { status: group.status, reason: group.reason },
          });
        }
      },
      async rowCounts(batchId) {
        const groups = await db.importRow.groupBy({
          by: ["status"],
          where: { workspaceId, batchId: requireId(batchId) },
          _count: { _all: true },
        });
        const counts: Partial<Record<ImportRowState, number>> = {};
        for (const group of groups) counts[group.status] = group._count._all;
        return counts;
      },
      rowsIn: (batchId, states, afterRow, take) =>
        db.importRow.findMany({
          where: {
            workspaceId,
            batchId: requireId(batchId),
            status: { in: [...states] },
            rowNumber: { gt: afterRow },
          },
          orderBy: { rowNumber: "asc" },
          take,
          select: { rowNumber: true, cells: true, status: true, taskId: true, reason: true },
        }),
      async earlierTasks(fileSha256, exceptBatchId) {
        const batches = await db.importBatch.findMany({
          where: {
            workspaceId,
            fileSha256: requireName(fileSha256),
            id: { not: requireId(exceptBatchId) },
            status: { in: ["RUNNING", "DONE"] },
          },
          select: { id: true },
        });
        if (batches.length === 0) return [];
        const rows = await db.importRow.findMany({
          where: {
            workspaceId,
            batchId: { in: batches.map((b) => b.id) },
            status: { in: ["CREATED", "ALREADY"] },
            taskId: { not: null },
          },
          orderBy: [{ rowNumber: "asc" }, { id: "asc" }],
          select: { rowNumber: true, taskId: true },
        });
        const first = new Map<number, string>();
        for (const row of rows) {
          if (row.taskId !== null && !first.has(row.rowNumber)) first.set(row.rowNumber, row.taskId);
        }
        return [...first].map(([rowNumber, taskId]) => ({ rowNumber, taskId }));
      },
      running: () =>
        db.importBatch.findMany({
          where: { workspaceId, status: "RUNNING" },
          select: { id: true, runNo: true },
        }),
      async earlierRuns(fileSha256, exceptBatchId) {
        const batches = await db.importBatch.findMany({
          where: {
            workspaceId,
            fileSha256: requireName(fileSha256),
            id: { not: requireId(exceptBatchId) },
            startedAt: { not: null },
          },
          orderBy: [{ startedAt: "desc" }, { id: "desc" }],
          take: 5,
          select: { id: true, startedAt: true, startedById: true },
        });
        const runs: { id: string; startedAt: Date | null; startedById: string | null; created: number }[] = [];
        for (const batch of batches) {
          runs.push({
            ...batch,
            created: await db.importRow.count({
              where: { workspaceId, batchId: batch.id, status: "CREATED" },
            }),
          });
        }
        return runs;
      },
      rows: (batchId, afterRow, take) =>
        db.importRow.findMany({
          where: {
            workspaceId,
            batchId: requireId(batchId),
            rowNumber: { gt: afterRow },
          },
          orderBy: { rowNumber: "asc" },
          take,
          select: {
            rowNumber: true,
            cells: true,
            status: true,
            taskId: true,
            reason: true,
          },
        }),
    },
    checklist: {
      list: (taskId) =>
        db.checklistItem.findMany({
          where: { workspaceId, taskId: requireId(taskId) },
          select: CHECKLIST_ITEM,
          orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        }),
      count: (taskId) =>
        db.checklistItem.count({
          where: { workspaceId, taskId: requireId(taskId) },
        }),
      async add(taskId, text) {
        const task = requireId(taskId);
        const last = await db.checklistItem.aggregate({
          where: { workspaceId, taskId: task },
          _max: { position: true },
        });
        return orRefused(
          db.checklistItem.create({
            data: {
              workspaceId,
              taskId: task,
              text: requireName(text),
              position: (last._max.position ?? 0) + 1,
            },
            select: CHECKLIST_ITEM,
          }),
        );
      },
      async restore(taskId, item) {
        if (!Number.isSafeInteger(item.position) || item.position < 0) {
          throw new TypeError("A position is needed.");
        }
        return orRefused(
          db.checklistItem.create({
            data: {
              workspaceId,
              taskId: requireId(taskId),
              text: requireName(item.text),
              done: item.done === true,
              position: item.position,
              doneAt: item.done === true ? new Date() : null,
            },
            select: CHECKLIST_ITEM,
          }),
        );
      },
      find: (taskId, id) =>
        db.checklistItem.findFirst({
          where: { workspaceId, taskId: requireId(taskId), id: requireId(id) },
          select: CHECKLIST_ITEM,
        }),
      async setDone(taskId, id, done, now) {
        const { count } = await db.checklistItem.updateMany({
          where: { workspaceId, taskId: requireId(taskId), id: requireId(id) },
          data: { done: done === true, doneAt: done === true ? now : null },
        });
        return count > 0;
      },
      async setText(taskId, id, text) {
        const { count } = await db.checklistItem.updateMany({
          where: { workspaceId, taskId: requireId(taskId), id: requireId(id) },
          data: { text: requireName(text) },
        });
        return count > 0;
      },
      async remove(taskId, id) {
        const { count } = await db.checklistItem.deleteMany({
          where: { workspaceId, taskId: requireId(taskId), id: requireId(id) },
        });
        return count > 0;
      },
    },
    customFields: (() => {
      const read = async (
        where: Prisma.CustomFieldWhereInput,
      ): Promise<CustomFieldRecord[]> => {
        const fields = await db.customField.findMany({
          where: { ...where, workspaceId },
          select: CUSTOM_FIELD,
        });
        if (fields.length === 0) return [];
        const options = await db.customFieldOption.findMany({
          where: {
            workspaceId,
            fieldId: { in: fields.map((field) => field.id) },
          },
          select: CUSTOM_FIELD_OPTION,
          orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        });
        const byBy = fields.flatMap((field) =>
          field.archivedById ? [field.archivedById] : [],
        );
        const people =
          byBy.length === 0
            ? []
            : await db.membership.findMany({
                where: { workspaceId, id: { in: byBy } },
                select: { id: true, user: { select: { name: true, email: true } } },
              });
        const names = new Map(
          people.map((p) => [p.id, p.user.name ?? p.user.email]),
        );
        return fields
          .map(
            ({ archivedById, ...field }): CustomFieldRecord => ({
              ...field,
              archivedByName: archivedById
                ? (names.get(archivedById) ?? null)
                : null,
              options: options
                .filter((option) => option.fieldId === field.id)
                .map(({ id, name, position, retiredAt }) => ({
                  id,
                  name,
                  position,
                  retiredAt,
                })),
            }),
          )
          .sort(
            (a, b) =>
              Number(a.archivedAt !== null) - Number(b.archivedAt !== null) ||
              (a.archivedAt && b.archivedAt
                ? b.archivedAt.getTime() - a.archivedAt.getTime()
                : a.position - b.position) ||
              a.id.localeCompare(b.id),
          );
      };
      return {
        list: () => read({}),
        async find(id) {
          return (await read({ id: requireId(id) }))[0] ?? null;
        },
        async findByKey(key) {
          return (await read({ createKey: requireId(key) }))[0] ?? null;
        },
        create: ({ name, type, position, createKey }) =>
          orRefused(
            db.customField.create({
              data: {
                workspaceId,
                name: requireName(name),
                type,
                position,
                createKey: createKey ?? null,
              },
              select: { id: true },
            }),
          ),
        async rename(id, name) {
          await orRefused(
            db.customField.update({
              where: { id: requireId(id), workspaceId },
              data: { name: requireName(name) },
              select: { id: true },
            }),
          );
        },
        async place(id, position) {
          await orRefused(
            db.customField.update({
              where: { id: requireId(id), workspaceId },
              data: { position },
              select: { id: true },
            }),
          );
        },
        async setArchived(id, archived, position) {
          await orRefused(
            db.customField.update({
              where: { id: requireId(id), workspaceId },
              data: {
                archivedAt: archived ? archived.at : null,
                archivedById: archived ? requireId(archived.by) : null,
                ...(position !== undefined && { position }),
              },
              select: { id: true },
            }),
          );
        },
        createOption: (fieldId, { name, position, retired, now }) =>
          orRefused(
            db.customFieldOption.create({
              data: {
                workspaceId,
                fieldId: requireId(fieldId),
                name: requireName(name),
                position,
                retiredAt: retired ? now : null,
              },
              select: { id: true },
            }),
          ),
        async updateOption(fieldId, id, { name, position, retiredAt }) {
          await db.customFieldOption.updateMany({
            where: { workspaceId, fieldId: requireId(fieldId), id: requireId(id) },
            data: { name: requireName(name), position, retiredAt },
          });
        },
        async removeOption(fieldId, id) {
          await db.customFieldOption.deleteMany({
            where: { workspaceId, fieldId: requireId(fieldId), id: requireId(id) },
          });
        },
      };
    })(),
    customValues: (() => {
      const record = (row: {
        fieldId: string;
        textValue: string | null;
        numberValue: Prisma.Decimal | null;
        dateValue: Date | null;
        optionId: string | null;
      }): CustomValueRecord => ({
        fieldId: row.fieldId,
        text: row.textValue,
        number: row.numberValue === null ? null : plainDecimal(row.numberValue),
        day: row.dateValue === null ? null : row.dateValue.toISOString().slice(0, 10),
        optionId: row.optionId,
      });
      const select = {
        fieldId: true,
        textValue: true,
        numberValue: true,
        dateValue: true,
        optionId: true,
      } satisfies Prisma.CustomFieldValueSelect;
      const columns = (value: CustomValueWrite) => {
        const typed = value as Record<string, unknown>;
        const one = (key: string) => {
          if (!isUsableId(typed[key]) || Object.keys(typed).length !== 1) {
            throw new TypeError("A value is needed.");
          }
          return typed[key] as string;
        };
        return {
          textValue: "text" in value ? one("text") : null,
          numberValue: "number" in value ? decimalText(one("number")) : null,
          dateValue: "day" in value ? dayValue(one("day")) : null,
          optionId: "optionId" in value ? requireId(one("optionId")) : null,
        };
      };
      return {
        async forTask(taskId) {
          return (
            await db.customFieldValue.findMany({
              where: { workspaceId, taskId: requireId(taskId) },
              select,
            })
          ).map(record);
        },
        async find(taskId, fieldId) {
          const row = await db.customFieldValue.findFirst({
            where: {
              workspaceId,
              taskId: requireId(taskId),
              fieldId: requireId(fieldId),
            },
            select,
          });
          return row ? record(row) : null;
        },
        async set(taskId, fieldId, value) {
          const task = requireId(taskId);
          const field = requireId(fieldId);
          const data = columns(value);
          const { count } = await db.customFieldValue.updateMany({
            where: { workspaceId, taskId: task, fieldId: field },
            data,
          });
          if (count > 0) return;
          await orRefused(
            db.customFieldValue.create({
              data: { workspaceId, taskId: task, fieldId: field, ...data },
              select: { id: true },
            }),
          );
        },
        async clear(taskId, fieldId) {
          const { count } = await db.customFieldValue.deleteMany({
            where: {
              workspaceId,
              taskId: requireId(taskId),
              fieldId: requireId(fieldId),
            },
          });
          return count > 0;
        },
        async usage() {
          const [byField, byOption, byTask] = await Promise.all([
            db.customFieldValue.groupBy({
              by: ["fieldId"],
              where: { workspaceId },
              _count: { _all: true },
            }),
            db.customFieldValue.groupBy({
              by: ["optionId"],
              where: { workspaceId, optionId: { not: null } },
              _count: { _all: true },
            }),
            db.customFieldValue.groupBy({
              by: ["taskId"],
              where: { workspaceId },
            }),
          ]);
          return {
            fields: Object.fromEntries(
              byField.map((row) => [row.fieldId, row._count._all]),
            ),
            options: Object.fromEntries(
              byOption.flatMap((row) =>
                row.optionId ? [[row.optionId, row._count._all]] : [],
              ),
            ),
            values: byField.reduce((sum, row) => sum + row._count._all, 0),
            tasks: byTask.length,
          };
        },
      };
    })(),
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
              taskId: row.taskId === null ? null : requireId(row.taskId),
              recurrenceRuleId:
                row.recurrenceRuleId == null ? null : requireId(row.recurrenceRuleId),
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
      async reminderTasks(ownerId, days) {
        const rows = await db.task.findMany({
          where: {
            workspaceId,
            ownerId: requireId(ownerId),
            dueDate: { in: days },
            reportedDoneAt: null,
            status: { category: { notIn: ["DONE", "PARKED"] } },
          },
          select: ESCALATION_TASK,
          orderBy: { number: "asc" },
          take: 50,
        });
        return rows.map((row) => ({
          ...escalationTaskOf(row),
          dueDate: row.dueDate!,
        }));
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
          // A row has a task or, for a skipped recurrence day, a rule (E08 S66).
          where: {
            workspaceId,
            recipientId: requireId(recipientId),
            inApp: true,
          },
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
      async unreadOn(recipientId, taskId, event) {
        const rows = await db.notification.findMany({
          where: {
            workspaceId,
            recipientId: requireId(recipientId),
            taskId: requireId(taskId),
            event,
            inApp: true,
            readAt: null,
          },
          select: NOTIFICATION_LINE,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 5,
        });
        return notificationLines(db, workspaceId, rows);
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
        // A removal under way is waited for by both statements. One that comes
        // between them leaves nothing to lock, so the tag is made again.
        for (let attempt = 0; attempt < 5; attempt++) {
          await db.tag.createMany({
            data: [{ name: wanted, workspaceId }],
            skipDuplicates: true,
          });
          const [held] = await db.tag.updateManyAndReturn({
            where: { workspaceId, name: { equals: wanted } },
            // Its own workspace again: a lock, not a change.
            data: { workspaceId },
            select: { id: true, name: true },
          });
          if (held) return held;
        }
        throw new NotFoundError();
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
      async taskCounts() {
        const rows = await db.taskTag.groupBy({
          by: ["tagId"],
          where: { workspaceId },
          _count: { _all: true },
        });
        return rows.map((row) => ({ tagId: row.tagId, count: row._count._all }));
      },
      async hold(id) {
        const [held] = await db.tag.updateManyAndReturn({
          where: { id: requireId(id), workspaceId },
          // Its own workspace again: a lock, not a change.
          data: { workspaceId },
          select: { id: true, name: true },
        });
        return held ?? null;
      },
      async remove(id) {
        await orRefused(
          db.tag.delete({
            where: { id: requireId(id), workspaceId },
            select: { id: true },
          }),
        );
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
          select: { ...DELIVERABLE_ROW, ...DELIVERABLE_SOURCE, addedBy: { select: PERSON } },
          orderBy: { version: "desc" },
        });
        return row && deliverableRecord(row);
      },
      async versions(taskId, only) {
        const rows = await db.deliverable.findMany({
          where: {
            workspaceId,
            taskId: requireId(taskId),
            ...(only?.shared ? { sharedAt: { not: null } } : {}),
          },
          select: { ...DELIVERABLE_ROW, ...DELIVERABLE_SOURCE, addedBy: { select: PERSON } },
          orderBy: { version: "desc" },
        });
        return rows.map(deliverableRecord);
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
      async uploadsBy(membershipId, since) {
        return db.activityEntry.count({
          where: {
            workspaceId,
            entityType: "task",
            actorId: requireId(membershipId),
            field: "deliverable",
            source: "APP",
            createdAt: { gt: since },
            newValue: { not: null },
            // A link is an entry of the same field. It always has a "/", which
            // cleanFileName never leaves in a file's name.
            NOT: { newValue: { contains: "/" } },
          },
        });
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
              sourceMessageId:
                next.sourceMessageId == null ? null : requireId(next.sourceMessageId),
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
          data: { status: "SUPERSEDED", settledAt: new Date() },
        });
        return count > 0;
      },
      async decide(id, { status, decidedById, note, via = "PORTAL" }) {
        if (via !== "PORTAL" && via !== "TOKEN") {
          throw new TypeError("Not a decision channel.");
        }
        const now = new Date();
        const { count } = await db.approval.updateMany({
          where: { workspaceId, id: requireId(id), status: "PENDING" },
          data: {
            status,
            decidedById: requireId(decidedById),
            decidedAt: now,
            settledAt: now,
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
        const [rows, waiting] = await Promise.all([
          db.approval.findMany({
            where: {
              ...where,
              OR: [
                { status: { in: ["APPROVED", "CHANGES_REQUESTED"] } },
                { status: "SUPERSEDED", supersededByVersion: { not: null } },
              ],
            },
            select: INBOX_APPROVAL,
            orderBy: [{ settledAt: "desc" }, { id: "desc" }],
            take,
          }),
          db.approval.findMany({
            where: { ...where, status: "PENDING" },
            select: { taskId: true },
          }),
        ]);
        const waitingTasks = new Set(waiting.map((row) => row.taskId));
        return rows.map((row) => asInbox(row, waitingTasks.has(row.taskId)));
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
      async email({ to, subject, body, notification }) {
        const { id } = await db.outboundEmail.create({
          data: {
            to: requireName(to),
            subject: String(subject),
            body: String(body),
            workspaceId,
            ...(notification && {
              headers: notification.headers,
              messageId: notification.messageId,
              taskId: notification.taskId === null ? null : requireId(notification.taskId),
            }),
          },
          select: { id: true },
        });
        return id;
      },
      async whatsapp({ userId, template, params, taskId }) {
        const { id } = await db.outboundWhatsApp.create({
          data: {
            userId: requireId(userId),
            template: requireName(template),
            params,
            workspaceId,
            ...(taskId === undefined ? {} : { taskId: requireId(taskId) }),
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
              sourceMessageId: entry.sourceMessageId ?? null,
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
      async latestOf(entityType, entityId, field, since) {
        return db.activityEntry.findFirst({
          where: {
            workspaceId,
            entityType: requireName(entityType),
            entityId: requireId(entityId),
            field: requireName(field),
            ...(since && { createdAt: { gte: since } }),
          },
          select: ACTIVITY,
          orderBy: [{ createdAt: "desc" }, { sequence: "desc" }],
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
  const unguarded = client ?? defaultDbClient();
  const db = withTenantGuard(unguarded);
  const scoped = scopedData(db, workspaceId);

  return {
    ...scoped,
    activity: {
      ...scoped.activity,
      portalFeed: async (clientId, page) =>
        readPortalFeed(unguarded, workspaceId, requireId(clientId), page),
    },
    // The transaction client of an extended client keeps the extension.
    // In a burst of writes a transaction queues for a connection: wait longer
    // than Prisma's 2 s default rather than fail the person's action (P2028).
    transaction: (fn) =>
      db.$transaction((tx) => fn(scopedData(tx, workspaceId)), {
        maxWait: 10_000,
        // The import mapping writes a statement for each distinct row reason.
        timeout: 30_000,
      }),
  };
}
