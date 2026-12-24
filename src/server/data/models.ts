import type { Prisma } from "../../generated/prisma/client";

/**
 * - tenant: belongs to one workspace; reachable only with that workspace's id.
 * - global: shared across workspaces; looked up outside the tenant data layer.
 * - system: infrastructure; never reachable through the tenant data layer.
 */
export type ModelScope =
  | {
      kind: "tenant";
      key: "workspaceId" | "id";
      /** Rows are added and read, never changed or deleted. */
      appendOnly?: true;
    }
  | { kind: "global" }
  | { kind: "system" }
  /**
   * A system table that a workspace's own transaction may add rows to, so that
   * the message or job is committed or rolled back with the change that asked
   * for it (S42). Only create is allowed, always naming the workspace; nothing
   * can be read, changed or deleted through the tenant layer. These models have
   * no relations, so their rows may hold JSON.
   */
  | { kind: "outbox"; key: "workspaceId" };

const tenant = { kind: "tenant", key: "workspaceId" } as const;
const outbox = { kind: "outbox", key: "workspaceId" } as const;

/** Every Prisma model must be listed. The guard denies anything that is not. */
export const MODEL_SCOPES: Record<Prisma.ModelName, ModelScope> = {
  // The workspace is its own tenant, so it is scoped by its id.
  Workspace: { kind: "tenant", key: "id" },
  Membership: tenant,
  Invitation: tenant,
  ClientCompany: tenant,
  ClientManager: tenant,
  Project: tenant,
  TaskStatus: tenant,
  Task: tenant,
  Deliverable: tenant,
  Approval: tenant,
  // Found by token hash only through src/server/identity; everything else
  // through forWorkspace.
  ApprovalLinkToken: tenant,
  // What was sent for a request; the messages themselves are in the outbox.
  ApprovalMessage: tenant,
  // A person's saved filters and grouping for one page (E06 S52); renamed,
  // updated and deleted by the person who made it.
  SavedView: tenant,
  // One thing someone should hear about (E07 S124); only `readAt` ever changes.
  Notification: tenant,
  // A person's notification choices that differ from the start (E07 S59);
  // replaced as a whole when they save.
  NotificationPreference: tenant,
  // A step on a task's checklist (E08 S63); staff only, never reaches the portal.
  ChecklistItem: tenant,
  // "A template turned Advanced mode on" and who dismissed it (E09 S71); staff
  // only, never reaches the portal.
  ModeNotice: tenant,
  // Forwarding addresses, who may send mail that becomes work, and the messages
  // that arrived (E10 S80, S81); staff only, never reach the portal.
  CaptureAddress: tenant,
  AllowedSender: tenant,
  InboundMessage: tenant,
  // An uploaded spreadsheet as parsed text and its rows (E09 S74); staff only,
  // never reaches the portal.
  ImportBatch: tenant,
  ImportRow: tenant,
  // A rule that makes tasks on a schedule, and what it did each day (E08 S65);
  // staff only, never reaches the portal.
  RecurrenceRule: tenant,
  RecurrenceRun: tenant,
  // A custom field and the choices of a dropdown (E08 S68); staff only, never
  // reaches the portal.
  CustomField: tenant,
  CustomFieldOption: tenant,
  // What a task holds for a custom field (E08 S69); staff only, never reaches
  // the portal.
  CustomFieldValue: tenant,
  // An Admin's export of the whole workspace (E11 S91): status, counts and the
  // storage key of the zip; staff only, Admin only, never reaches the portal.
  WorkspaceExport: tenant,
  // The audit record of an access copy or an erasure of one person's data (E11
  // S93): names the person by id and role only; staff only, Admin only, never
  // reaches the portal.
  DataRequest: tenant,
  ActivityEntry: { ...tenant, appendOnly: true },
  TaskWatcher: tenant,
  Tag: tenant,
  TaskTag: tenant,
  Comment: { ...tenant, appendOnly: true },
  CommentMention: { ...tenant, appendOnly: true },
  User: { kind: "global" },
  // What a person agreed to or withdrew (E11 S92): append-only in the database,
  // reached only through src/server/identity/consent-store.ts.
  ConsentRecord: { kind: "global" },
  Session: { kind: "system" },
  VerificationToken: { kind: "system" },
  SignUpRequest: { kind: "system" },
  // A new address waiting to be confirmed, and former names and addresses (E11
  // S142); reached only through src/server/identity.
  EmailChange: { kind: "system" },
  FormerDetail: { kind: "system" },
  // A planned deletion of a workspace, which outlives it (E11 S145); changed only
  // through src/server/identity.
  WorkspaceDeletion: { kind: "system" },
  OutboundEmail: outbox,
  OutboundWhatsApp: outbox,
  ScheduledJob: outbox,
  // Counts of email requests (E01 S101); before anyone is known.
  RateLimit: { kind: "system" },
  AppMeta: { kind: "system" },
};
