// Import, step 3 (E09 S76): the rules of running an import that need no
// database: the job's name and keys, the size of a chunk, what a row becomes
// when it is made into a task, how progress is counted and worded, and the
// error report. Pure: the server side (src/server/work/import-run.ts) does the
// reading and writing.
import { writeCsv } from "./tabular";
import { parseDay } from "./task";
import type { ResolvedTask } from "./import-validate";

export const IMPORT_RUN_JOB = "import.run";

/** Rows made into tasks by one job, in one transaction. The numbering lock is held that long. */
export const IMPORT_CHUNK_SIZE = 200;

/** How often the page asks how far the run has got. */
export const IMPORT_POLL_MS = 1500;

/** Skipped rows listed on the page; the report has them all. */
export const IMPORT_LISTED_ROWS = 50;

/** The most tags a task has (the same limit as the task page). */
export { TAGS_PER_TASK as IMPORT_TAGS_PER_TASK } from "./task-activity";

/** The start of the key of every job of one run of a batch (`jobProgress` and the sweep use it). */
export const importRunKeyPrefix = (batchId: string, runNo: number) =>
  `${IMPORT_RUN_JOB}:${batchId}:${runNo}:`;

/** Chunk `seq` (from 0) of run `runNo` of a batch: one job each, made when the one before it is done. */
export const importRunJobKey = (batchId: string, runNo: number, seq: number) =>
  `${importRunKeyPrefix(batchId, runNo)}${seq}`;

export interface JobPayload {
  batchId: string;
  runNo: number;
  seq: number;
}

/** The payload of a job, or null if it is not one of ours. */
export function readPayload(payload: unknown): JobPayload | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { batchId, runNo, seq } = payload as Record<string, unknown>;
  return typeof batchId === "string" &&
    batchId !== "" &&
    Number.isInteger(runNo) &&
    Number.isInteger(seq)
    ? { batchId, runNo: runNo as number, seq: seq as number }
    : null;
}

/** What each state of a batch's rows adds up to. */
export interface RunCounts {
  /** Rows in the file. */
  rows: number;
  created: number;
  /** Refused, with a reason (at mapping or at run time). */
  skipped: number;
  /** Refused for a reason of the row's own while it was being saved. */
  failed: number;
  /** Not made again: an earlier import of the same file made them. */
  already: number;
  /** Not looked at yet. */
  pending: number;
}

export function countsOf(
  rowCount: number,
  states: Partial<Record<"PENDING" | "CREATED" | "SKIPPED" | "FAILED" | "ALREADY", number>>,
): RunCounts {
  return {
    rows: rowCount,
    created: states.CREATED ?? 0,
    skipped: states.SKIPPED ?? 0,
    failed: states.FAILED ?? 0,
    already: states.ALREADY ?? 0,
    pending: states.PENDING ?? 0,
  };
}

/** Rows the run has dealt with. */
export const processedOf = (counts: RunCounts) => counts.rows - counts.pending;

/** Rows that are in the report: refused, whichever way. */
export const reportedOf = (counts: RunCounts) => counts.skipped + counts.failed;

/** Whole percent, never 100 until nothing is left. */
export function percentOf(counts: RunCounts): number {
  if (counts.rows <= 0) return 100;
  const done = Math.floor((processedOf(counts) / counts.rows) * 100);
  return counts.pending > 0 ? Math.min(done, 99) : 100;
}

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** The fields of a new task, from a checked row. Dates become days at 00:00 UTC. */
export function newTaskFrom(
  task: ResolvedTask,
  options: { number: number; assignedById: string },
) {
  return {
    number: options.number,
    title: task.title,
    description: task.description,
    clientId: task.clientId,
    projectId: task.projectId,
    ownerId: task.ownerId,
    assignedById: options.assignedById,
    statusId: task.statusId,
    priority: task.priority,
    // As the task form: Internal until someone shares it.
    visibility: "INTERNAL" as const,
    startDate: task.startDate ? parseDay(task.startDate) : null,
    dueDate: task.dueDate ? parseDay(task.dueDate) : null,
  };
}

/** The tags a task gets, the most it may have, and whether some were left out. */
export function tagsFor(tags: readonly string[], limit: number): { kept: string[]; dropped: number } {
  const kept = tags.slice(0, limit);
  return { kept, dropped: tags.length - kept.length };
}

export const TAGS_TRIMMED = (limit: number) =>
  `Only the first ${limit} tags were kept.`;

/** "client-tasks-q1.csv" gives "import-report-client-tasks-q1.csv": safe in a header and on disk. */
export function reportFileName(importName: string): string {
  const base = importName.replace(/\.[^.]*$/, "");
  const safe = base
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 80);
  return `import-report-${safe || "file"}.csv`;
}

/**
 * The error report: the row number, the cells as they were in the file, and why
 * the row was not imported. Every cell that a spreadsheet would run as a formula
 * is written as text (see `writeCsv`).
 */
export function reportCsv(
  headers: readonly string[],
  rows: readonly { rowNumber: number; cells: readonly string[]; reason: string | null }[],
): string {
  return writeCsv([
    ["Row", ...headers, "Reason"],
    ...rows.map((row) => [
      row.rowNumber,
      ...headers.map((_, column) => row.cells[column] ?? ""),
      row.reason ?? "",
    ]),
  ]);
}
