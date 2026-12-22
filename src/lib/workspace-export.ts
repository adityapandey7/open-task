// Export all workspace data (E11 S91): the rules that need no database. Which
// tables go in the file and under what name, what is left out of them and why,
// how a row becomes a line of a spreadsheet, the file name, the README, and the
// words and numbers the page shows. Pure: the server side
// (src/server/work/workspace-export.ts) reads, writes and checks who may.
import { utcMoment } from "./dates";
import { localToday } from "./work-day";

export const EXPORT_WORKSPACE_JOB = "export.workspace";
export const EXPORT_EXPIRE_JOB = "export.expire";

/** A download link lasts this long after the file is ready. */
export const EXPORT_LINK_MS = 24 * 60 * 60_000;
/**
 * The job is queued just after the request is saved, so for this long a
 * PREPARING export with no job yet is still counted as being made.
 */
export const EXPORT_JOB_GRACE_MS = 2 * 60_000;
/** How often the page asks how far the export has got. */
export const EXPORT_POLL_MS = 3000;
/** Rows read from the database at a time. */
export const EXPORT_PAGE_ROWS = 500;
/** More than a zip without the 64-bit extension can hold: the export stops with a plain message. */
export const EXPORT_MAX_BYTES = 2_000_000_000;
export const EXPORT_MAX_ENTRIES = 60_000;

export const exportJobKey = (exportId: string) => `${EXPORT_WORKSPACE_JOB}:${exportId}`;
export const expireJobKey = (exportId: string) => `${EXPORT_EXPIRE_JOB}:${exportId}`;

export interface JobPayload {
  exportId: string;
}

/** The payload of a job, or null if it is not one of ours. */
export function readPayload(payload: unknown): JobPayload | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { exportId } = payload as Record<string, unknown>;
  return typeof exportId === "string" && exportId !== "" ? { exportId } : null;
}

/**
 * Every table of a workspace that goes in the export: the model, the name of
 * its spreadsheet (in `csv/`) and the words the README uses.
 */
export const EXPORT_TABLES = [
  { model: "Workspace", file: "workspace", label: "The workspace itself" },
  { model: "Membership", file: "members", label: "Members and client users, with name and email" },
  { model: "Invitation", file: "invitations", label: "Invitations sent" },
  { model: "ClientCompany", file: "clients", label: "Clients" },
  { model: "ClientManager", file: "client-managers", label: "Which Manager looks after which client" },
  { model: "Project", file: "projects", label: "Projects" },
  { model: "TaskStatus", file: "statuses", label: "Task statuses" },
  { model: "Task", file: "tasks", label: "Tasks" },
  { model: "TaskWatcher", file: "task-watchers", label: "Who watches which task" },
  { model: "Tag", file: "tags", label: "Tags" },
  { model: "TaskTag", file: "task-tags", label: "Which tags are on which task" },
  { model: "ChecklistItem", file: "checklist-items", label: "Checklist items" },
  { model: "Comment", file: "comments", label: "Comments" },
  { model: "CommentMention", file: "comment-mentions", label: "Who was mentioned in which comment" },
  { model: "Deliverable", file: "deliverables", label: "Deliverables (files and links)" },
  { model: "Approval", file: "approvals", label: "Approval requests and decisions" },
  { model: "ApprovalMessage", file: "approval-messages", label: "Approval requests sent by email or WhatsApp" },
  { model: "ActivityEntry", file: "activity", label: "The activity history" },
  { model: "Notification", file: "notifications", label: "Notifications" },
  { model: "NotificationPreference", file: "notification-preferences", label: "Notification choices" },
  { model: "SavedView", file: "saved-views", label: "Saved views" },
  { model: "ModeNotice", file: "mode-notices", label: "Template notices" },
  { model: "CustomField", file: "custom-fields", label: "Custom fields" },
  { model: "CustomFieldOption", file: "custom-field-options", label: "Choices of dropdown custom fields" },
  { model: "CustomFieldValue", file: "custom-field-values", label: "Custom field values on tasks" },
  { model: "RecurrenceRule", file: "recurrence-rules", label: "Recurring task rules" },
  { model: "RecurrenceRun", file: "recurrence-runs", label: "What each recurring rule did each day" },
  { model: "ImportBatch", file: "import-batches", label: "Imported spreadsheets" },
  { model: "ImportRow", file: "import-rows", label: "The rows of imported spreadsheets" },
  { model: "CaptureAddress", file: "forwarding-addresses", label: "Forwarding addresses, without their secret part" },
  { model: "AllowedSender", file: "allowed-senders", label: "Who may send email or WhatsApp that becomes work" },
  { model: "InboundMessage", file: "inbound-messages", label: "Email and WhatsApp messages received" },
] as const;

export type ExportModel = (typeof EXPORT_TABLES)[number]["model"];

/**
 * Tenant models that are not in the file, and why. A test fails for a tenant
 * model that is in neither list, so a new table cannot be forgotten.
 */
export const EXPORT_LEFT_OUT = {
  ApprovalLinkToken:
    "Hashes of the no-login approval links. They are secrets, and holding one is not a record of the business.",
  WorkspaceExport:
    "The record of exports themselves.",
  DataRequest:
    "The audit record of personal data requests (E11 S93). It names people by id only, and an access copy is made for one person at a time.",
} as const;

/** Columns that are not written, by model: secrets that only the server uses. */
const OMITTED: Partial<Record<ExportModel, readonly string[]>> = {
  Invitation: ["tokenHash"],
  // The storage key is where the server keeps the file; the zip path replaces it.
  Deliverable: ["storageKey"],
  // The token is the secret half of a forwarding address: whoever has it can send mail in.
  CaptureAddress: ["token"],
  // Hashes the server compares; they say nothing to a reader.
  InboundMessage: ["senderHash", "dedupeKey"],
};

/** Columns added to a model's spreadsheet. */
const ADDED: Partial<Record<ExportModel, readonly string[]>> = {
  Membership: ["name", "email", "phone"],
  Deliverable: ["exportPath"],
};

/** The header row of a table, from the model's own columns. */
export function exportColumns(model: ExportModel, scalars: readonly string[]): string[] {
  const left = OMITTED[model] ?? [];
  return [...scalars.filter((column) => !left.includes(column)), ...(ADDED[model] ?? [])];
}

type Row = Record<string, unknown>;

export interface ShapeContext {
  /** The membership of the Admin who asked: the only phone number in the file. */
  requesterId: string;
}

/** The zip path of an uploaded file; the same for the same deliverable, so the spreadsheet can name it before the file is added. */
export function filePath(id: string, fileName: string | null): string {
  const clean = (fileName ?? "file")
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, "_")
    .replace(/^\.+/, "_")
    .trim()
    .slice(-100);
  return `files/${id}-${clean || "file"}`;
}

/**
 * One row as it is written: secrets left out, a member's name and email from
 * their account (their phone only for the Admin who asked), and an uploaded
 * file's place in the zip.
 */
export function shapeRow(model: ExportModel, row: Row, context: ShapeContext): Row {
  const out: Row = { ...row };
  for (const column of OMITTED[model] ?? []) delete out[column];
  if (model === "Membership") {
    const user = (out.user ?? {}) as { name?: string | null; email?: string; phone?: string | null };
    delete out.user;
    out.name = user.name ?? null;
    out.email = user.email ?? null;
    out.phone = row.id === context.requesterId ? (user.phone ?? null) : null;
  }
  if (model === "Deliverable") {
    out.exportPath =
      row.kind === "FILE" && typeof row.storageKey === "string"
        ? filePath(String(row.id), typeof row.fileName === "string" ? row.fileName : null)
        : null;
  }
  return out;
}

/** A value as the text of a spreadsheet cell. */
export function cellOf(value: unknown): string | number {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** The data row in header order. */
export const lineOf = (columns: readonly string[], row: Row) =>
  columns.map((column) => cellOf(row[column]));

/** "Brightside Studio" becomes "brightside-studio-export-2026-12-21.zip", with the workspace's own day. */
export function exportZipName(workspaceName: string, now: Date): string {
  const slug = workspaceName
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return `${slug || "workspace"}-export-${localToday(now).toISOString().slice(0, 10)}.zip`;
}

/** The short code that names a failed export when someone asks for help. */
export const referenceOf = (exportId: string) =>
  `EXP-${exportId.replaceAll("-", "").slice(0, 4).toUpperCase()}`;

/** "48.6 MB", "812 KB", "0 B". */
export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** "14 spreadsheets, 6,412 records, 384 files". */
export const containsText = (tables: number, records: number, files: number) =>
  `${plural(tables, "spreadsheet")}, ${plural(records, "record")}, ${plural(files, "file")}`;

export const STEP_TEXT = {
  records: "writing records to spreadsheets",
  files: "adding uploaded files",
  packing: "packing the zip file",
} as const;

export const FAILURE_TEXT = {
  files: "We could not read some uploaded files, so no download was made.",
  other: "Something went wrong while the file was being made, so no download was made.",
} as const;

export interface ReadmeInput {
  workspaceName: string;
  exportedAt: Date;
  requestedBy: string;
  tables: { file: string; label: string; count: number }[];
  fileCount: number;
}

/** The README that explains each file in the zip. Plain text. */
export function readmeText(input: ReadmeInput): string {
  const lines = [
    `Export of ${input.workspaceName}`,
    `Made on ${utcMoment(input.exportedAt)} for ${input.requestedBy}.`,
    "",
    "What is in this zip",
    "-------------------",
    "README.txt   This file.",
    "data.json    Every record below as one JSON file: { tables: { <name>: [ records ] } }.",
    "csv/         One spreadsheet (CSV, UTF-8) for each type of record:",
    ...input.tables.map(
      (table) => `  csv/${table.file}.csv   ${table.label} (${plural(table.count, "record")})`,
    ),
    `files/       ${plural(input.fileCount, "uploaded file")}, each named <deliverable id>-<file name>.`,
    "             The deliverables spreadsheet has an exportPath column that points at each one.",
    "",
    "Notes",
    "-----",
    "- Ids connect the files: tasks.csv has a clientId, a projectId and an ownerId that match ids in clients.csv, projects.csv and members.csv.",
    "- Times are in UTC (ISO 8601).",
    "- Members: names and emails are included. Phone numbers are included only for the Admin who asked for this export.",
    "- A cell that would run as a formula when opened in a spreadsheet starts with an apostrophe.",
    "- Left out on purpose: the hashes of no-login approval links and of invitation links (secrets), and the record of exports.",
    "- Nothing from any other workspace is in this file.",
    "",
  ];
  return lines.join("\r\n");
}
