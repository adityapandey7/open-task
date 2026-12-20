// The shape of an exported view (E09 S78, PDF in S79): the columns, how a task
// becomes a row of them, the cap and its notice, the file name and the formats.
// Pure: no I/O.
import { isoDay } from "./calendar";
import { APPROVAL_STATE_LABELS } from "./task-filters";
import { PRIORITY_LABELS, VISIBILITY_LABELS } from "./task";
import { localToday, WORKSPACE_TZ } from "./work-day";

/** The formats one route serves. S79 adds "pdf" here and to FORMAT_FILES. */
export const EXPORT_FORMATS = ["csv", "xlsx", "pdf"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export function parseExportFormat(value: unknown): ExportFormat | null {
  return EXPORT_FORMATS.find((format) => format === value) ?? null;
}

/** The type and extension of each format. */
export const FORMAT_FILES: Record<
  ExportFormat,
  { extension: string; contentType: string; label: string }
> = {
  csv: {
    extension: "csv",
    contentType: "text/csv; charset=utf-8",
    label: "CSV",
  },
  xlsx: {
    extension: "xlsx",
    contentType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    label: "Excel",
  },
  pdf: {
    extension: "pdf",
    contentType: "application/pdf",
    label: "PDF",
  },
};

/** Tasks in one file; a view of more is cut here and the file says so. */
export const EXPORT_CAP = 5000;
/** Rows read from the database at a time. */
export const EXPORT_PAGE_SIZE = 1000;

/** The header row, in order. No custom fields in v1. */
export const EXPORT_COLUMNS = [
  "Key",
  "Title",
  "Client",
  "Project",
  "Status",
  "Owner",
  "Priority",
  "Start",
  "Due",
  "Approval",
  "Tags",
  "Visibility",
] as const;

/** A task as the data layer reads it for an export. */
export interface ExportSource {
  number: number;
  title: string;
  priority: keyof typeof PRIORITY_LABELS;
  visibility: keyof typeof VISIBILITY_LABELS;
  approvalState: keyof typeof APPROVAL_STATE_LABELS;
  startDate: Date | null;
  dueDate: Date | null;
  owner: { name: string | null; email: string };
  status: { name: string };
  client: { name: string } | null;
  project: { name: string } | null;
  tags: string[];
}

/** The cells of one task, all text, in the order of EXPORT_COLUMNS. */
export function exportRecord(task: ExportSource): string[] {
  return [
    `T-${task.number}`,
    task.title,
    task.client?.name ?? "",
    task.project?.name ?? "",
    task.status.name,
    task.owner.name ?? task.owner.email,
    PRIORITY_LABELS[task.priority],
    task.startDate ? isoDay(task.startDate) : "",
    task.dueDate ? isoDay(task.dueDate) : "",
    APPROVAL_STATE_LABELS[task.approvalState],
    task.tags.join("; "),
    VISIBILITY_LABELS[task.visibility],
  ];
}

/** The line a capped file ends with. */
export const capNotice = (total: number) =>
  `Only the first ${EXPORT_CAP.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} tasks are in this file. Add filters to export the rest in parts.`;

/** "tasks-2026-12-18.csv": the workspace-local day, as the list shows dates. */
export function exportFileName(format: ExportFormat, now: Date): string {
  return `tasks-${isoDay(localToday(now))}.${FORMAT_FILES[format].extension}`;
}

/** "18 Dec 2026, 10:42" in the workspace's time zone, for the PDF's heading. */
export function exportedAtText(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: WORKSPACE_TZ,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("day")} ${get("month")} ${get("year")}, ${get("hour")}:${get("minute")}`;
}

/** Whether a view of this size is cut by the cap. */
export const overCap = (total: number) => total > EXPORT_CAP;
