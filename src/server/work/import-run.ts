// Importing tasks, step 3 (E09 S76): the run. Starting hands the batch to the
// `import.run` job, which makes the tasks 200 rows at a time. Every chunk is one
// transaction that holds the workspace lock (the one task numbering uses), so
// the tasks, the row results and the numbers are written together or not at all;
// a crash leaves the rows PENDING and a retry carries on from them. A job makes
// the next one when it is done, so the job runner takes turns with the
// notification tick and the lock is held per chunk only.
//
// The rows are checked again at run time with `checkImportRow` and the lookups
// of the person who started the run, read from the database as they are now
// (the same function and lookups the preview used), and the tasks are made
// without a single notification. Every function checks the actor itself; no
// Next.js imports.
import {
  decodeFixes,
  type ImportMapping,
} from "../../lib/import-mapping";
import { checkImportRow } from "../../lib/import-validate";
import {
  IMPORT_CHUNK_SIZE,
  IMPORT_LISTED_ROWS,
  IMPORT_RUN_JOB,
  IMPORT_TAGS_PER_TASK,
  TAGS_TRIMMED,
  countsOf,
  importRunJobKey,
  importRunKeyPrefix,
  newTaskFrom,
  readPayload,
  reportCsv,
  reportFileName,
  tagsFor,
  type RunCounts,
} from "../../lib/import-run";
import {
  forWorkspace,
  NameTakenError,
  NotFoundError,
  type ImportBatchRecord,
  type ImportRowRecord,
  type ImportRowResult,
  type ScopedData,
} from "../data";
import { enqueueJob, hasLiveJob, type JobHandler } from "../jobs";
import { canOpen } from "../policy/areas";
import { scopeFor } from "../policy/permissions";
import { changesBetween } from "./activity";
import type { Db, WorkActor } from "./actor";
import { importLookups } from "./import-mapping";
import { logged, orNull } from "./tasks";

const mayImport = (actor: { role: WorkActor["role"] }) =>
  canOpen(actor.role, "import");

const ALREADY = "Already imported: an earlier import of this file made this task.";
const UNKNOWN_REASON = "This row could not be imported.";
const FAILED = "This row could not be saved. Nothing was created for it.";

// ---- Liveness: is a job of this run still going to run? ----

/**
 * Whether a job of this run is waiting or running (a retry that is due later
 * counts; one that has used its attempts, or whose lease ran out with none
 * left, does not). A RUNNING batch with none is "interrupted".
 */
export function importRunAlive(
  workspaceId: string,
  batchId: string,
  runNo: number,
  now: Date,
  db?: Db,
): Promise<boolean> {
  return hasLiveJob(workspaceId, IMPORT_RUN_JOB, importRunKeyPrefix(batchId, runNo), now, db);
}

// ---- What the page shows ----

export type RunPhase =
  | "confirm"
  | "running"
  /** The jobs gave up or never came: Resume. */
  | "interrupted"
  /** The person's role or standing changed: the run stopped by itself. */
  | "stopped-role"
  | "stopped-deactivated"
  | "done";

export interface SkippedRow {
  rowNumber: number;
  title: string;
  client: string;
  reason: string;
}

export interface RunView {
  id: string;
  fileName: string;
  fileKind: "CSV" | "XLSX";
  rowCount: number;
  phase: RunPhase;
  /** At confirm, `already` is what an earlier import of the file made. */
  counts: RunCounts;
  /** Rows the run will make into tasks (confirm). */
  willCreate: number;
  /** The name of whoever saved the mapping, and of whoever started the run. */
  mappedBy: string | null;
  startedBy: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** The same file was run before. */
  repeat: { at: string; by: string | null; created: number } | null;
  /** A Manager: the clients they may import for. */
  limitedTo: string[] | null;
  /** The skipped rows, first ones only. */
  skipped: SkippedRow[];
  /** What the starter of a stopped run can no longer do (names the person). */
  stoppedFor: string | null;
}

export type RunRead =
  | { status: "denied" }
  | { status: "not-found" }
  /** Uploaded but never mapped: nothing to confirm yet. */
  | { status: "not-mapped"; fileName: string }
  | { status: "ok"; run: RunView };

type Found =
  | { status: "denied" | "not-found" }
  | { status: "not-mapped"; fileName: string }
  | { status: "ok"; batch: ImportBatchRecord };

async function findBatch(actor: WorkActor, id: unknown, db?: Db): Promise<Found> {
  if (!mayImport(actor)) return { status: "denied" };
  if (typeof id !== "string") return { status: "not-found" };
  const batch = await forWorkspace(actor, db).imports.batch(id);
  if (!batch) return { status: "not-found" };
  // A file is its uploader's: another person with import rights (a Manager) must
  // not read its rows, run it or download its report. An Admin may take any over.
  if (batch.createdById !== actor.membershipId && actor.role !== "ADMIN") {
    return { status: "not-found" };
  }
  if (batch.status === "UPLOADED") return { status: "not-mapped", fileName: batch.fileName };
  return { status: "ok", batch };
}

async function phaseOf(
  actor: WorkActor,
  batch: ImportBatchRecord,
  now: Date,
  db?: Db,
): Promise<RunPhase> {
  if (batch.status === "MAPPED") return "confirm";
  if (batch.status === "DONE") return "done";
  if (batch.stoppedReason === "role") return "stopped-role";
  if (batch.stoppedReason === "deactivated") return "stopped-deactivated";
  return (await importRunAlive(actor.workspaceId, batch.id, batch.runNo, now, db))
    ? "running"
    : "interrupted";
}

const nameOf = (person: { name: string | null; email: string } | undefined) =>
  person ? person.name?.trim() || person.email : null;

/** The rows that an earlier import of this file made, among the rows not yet run. */
async function alreadyBefore(data: ScopedData, batch: ImportBatchRecord): Promise<number> {
  const earlier = await data.imports.earlierTasks(batch.fileSha256, batch.id);
  if (earlier.length === 0) return 0;
  const rows = await data.imports.rowsIn(batch.id, ["PENDING"], 0, batch.rowCount + 1);
  const had = new Set(earlier.map((e) => e.rowNumber));
  return rows.filter((row) => had.has(row.rowNumber)).length;
}

async function skippedRows(
  data: ScopedData,
  batch: ImportBatchRecord,
  take: number,
): Promise<SkippedRow[]> {
  const rows = await data.imports.rowsIn(batch.id, ["SKIPPED", "FAILED"], 0, take);
  const column = (field: string) => batch.mapping.indexOf(field);
  const title = column("title");
  const client = column("client");
  return rows.map((row) => ({
    rowNumber: row.rowNumber,
    title: title < 0 ? "" : (row.cells[title] ?? "").trim(),
    client: client < 0 ? "" : (row.cells[client] ?? "").trim(),
    reason: row.reason ?? UNKNOWN_REASON,
  }));
}

/** Step 3 as it opens, whatever state the batch is in. */
export async function openImportRun(
  actor: WorkActor,
  batchId: unknown,
  db?: Db,
  now: Date = new Date(),
): Promise<RunRead> {
  const found = await findBatch(actor, batchId, db);
  if (found.status !== "ok") return found;
  const { batch } = found;
  const data = forWorkspace(actor, db);
  const [phase, states, people] = await Promise.all([
    phaseOf(actor, batch, now, db),
    data.imports.rowCounts(batch.id),
    data.members.people(),
  ]);
  const counts = countsOf(batch.rowCount, states);
  let willCreate = 0;
  if (phase === "confirm") {
    counts.already = await alreadyBefore(data, batch);
    willCreate = Math.max(0, counts.pending - counts.already);
  }
  const earlier = await data.imports.earlierRuns(batch.fileSha256, batch.id);
  const lastRun = earlier.find((run) => run.startedAt !== null) ?? null;
  const person = (id: string | null) => nameOf(people.find((p) => p.id === id));
  const limited = scopeFor(actor.role, "import.manage") !== "all";
  let limitedTo: string[] | null = null;
  if (limited) {
    const lookups = await importLookups(actor, data);
    limitedTo = lookups.clients.filter((c) => c.assigned).map((c) => c.name);
  }
  return {
    status: "ok",
    run: {
      id: batch.id,
      fileName: batch.fileName,
      fileKind: batch.fileKind,
      rowCount: batch.rowCount,
      phase,
      counts,
      willCreate,
      mappedBy: person(batch.mappedById ?? batch.createdById),
      startedBy: person(batch.startedById),
      startedAt: batch.startedAt?.toISOString() ?? null,
      finishedAt: batch.finishedAt?.toISOString() ?? null,
      repeat:
        lastRun?.startedAt && phase === "confirm"
          ? { at: lastRun.startedAt.toISOString(), by: person(lastRun.startedById), created: lastRun.created }
          : null,
      limitedTo,
      skipped:
        phase === "confirm" || phase === "running"
          ? []
          : await skippedRows(data, batch, IMPORT_LISTED_ROWS),
      stoppedFor:
        phase === "stopped-role" || phase === "stopped-deactivated"
          ? person(batch.startedById)
          : null,
    },
  };
}

export type ProgressRead =
  | { status: "denied" }
  | { status: "not-found" }
  | { status: "ok"; phase: RunPhase; counts: RunCounts; finishedAt: string | null };

/** How far the run has got: what the page asks every moment while it runs. */
export async function readImportProgress(
  actor: WorkActor,
  batchId: unknown,
  db?: Db,
  now: Date = new Date(),
): Promise<ProgressRead> {
  const found = await findBatch(actor, batchId, db);
  if (found.status === "denied") return found;
  if (found.status !== "ok") return { status: "not-found" };
  const { batch } = found;
  const data = forWorkspace(actor, db);
  const [phase, states] = await Promise.all([
    phaseOf(actor, batch, now, db),
    data.imports.rowCounts(batch.id),
  ]);
  return {
    status: "ok",
    phase,
    counts: countsOf(batch.rowCount, states),
    finishedAt: batch.finishedAt?.toISOString() ?? null,
  };
}

// ---- Starting and resuming ----

export type StartOutcome =
  | { status: "denied" }
  | { status: "not-found" }
  /** The file has not been mapped. */
  | { status: "not-mapped" }
  /** Another import of this workspace is still running. */
  | { status: "busy" }
  /** Started, or already started by another click or tab: the page shows the run. */
  | { status: "ok"; started: boolean };

function enqueueChunk(
  workspaceId: string,
  batchId: string,
  runNo: number,
  seq: number,
  now: Date,
  db?: Db,
) {
  return enqueueJob(
    {
      kind: IMPORT_RUN_JOB,
      dedupeKey: importRunJobKey(batchId, runNo, seq),
      runAt: now,
      payload: { batchId, runNo, seq },
      workspaceId,
    },
    db,
  );
}

/**
 * Confirms a mapped batch and queues its first chunk. Two starts (a double click,
 * two tabs) make one run: the batch moves from MAPPED to RUNNING once.
 */
export async function startImport(
  actor: WorkActor,
  batchId: unknown,
  db?: Db,
  now: Date = new Date(),
): Promise<StartOutcome> {
  const found = await findBatch(actor, batchId, db);
  if (found.status !== "ok") {
    return found.status === "not-mapped" ? { status: "not-mapped" } : found;
  }
  const { batch } = found;
  if (batch.status !== "MAPPED") return { status: "ok", started: false };

  const outcome = await forWorkspace(actor, db).transaction(
    async (tx): Promise<StartOutcome> => {
      // Starts take turns: two imports never both begin.
      await tx.tasks.holdNumbering();
      const asking = await tx.members.hold(actor.membershipId);
      if (
        !asking ||
        asking.deactivatedAt !== null ||
        asking.role !== actor.role ||
        scopeFor(asking.role, "import.manage") === "none"
      ) {
        return { status: "denied" };
      }
      for (const other of await tx.imports.running()) {
        if (
          other.id !== batch.id &&
          (await importRunAlive(actor.workspaceId, other.id, other.runNo, now, db))
        ) {
          return { status: "busy" };
        }
      }
      const started = await tx.imports.start(batch.id, actor.membershipId, now);
      return { status: "ok", started };
    },
  );
  if (outcome.status === "ok" && outcome.started) {
    // After the commit: a crash before this leaves a RUNNING batch with no
    // job, which the page offers to resume.
    await enqueueChunk(actor.workspaceId, batch.id, 1, 0, now, db);
  }
  return outcome;
}

export type ResumeOutcome =
  | { status: "denied" }
  | { status: "not-found" }
  /** The run is not stopped (it is going, or it is over). */
  | { status: "not-stopped" }
  | { status: "busy" }
  | { status: "ok" };

/**
 * Carries on a run that stopped: the person who asks takes it over (the run is
 * theirs from here on, under their rights), and nothing already made is made
 * again.
 */
export async function resumeImport(
  actor: WorkActor,
  batchId: unknown,
  db?: Db,
  now: Date = new Date(),
): Promise<ResumeOutcome> {
  const found = await findBatch(actor, batchId, db);
  if (found.status !== "ok") {
    return found.status === "not-mapped" ? { status: "not-found" } : found;
  }
  const { batch } = found;
  if (batch.status !== "RUNNING") return { status: "not-stopped" };
  if (
    !batch.stoppedReason &&
    (await importRunAlive(actor.workspaceId, batch.id, batch.runNo, now, db))
  ) {
    return { status: "not-stopped" };
  }
  const outcome = await forWorkspace(actor, db).transaction(
    async (tx): Promise<ResumeOutcome & { runNo?: number }> => {
      await tx.tasks.holdNumbering();
      const asking = await tx.members.hold(actor.membershipId);
      if (
        !asking ||
        asking.deactivatedAt !== null ||
        asking.role !== actor.role ||
        scopeFor(asking.role, "import.manage") === "none"
      ) {
        return { status: "denied" };
      }
      for (const other of await tx.imports.running()) {
        if (
          other.id !== batch.id &&
          (await importRunAlive(actor.workspaceId, other.id, other.runNo, now, db))
        ) {
          return { status: "busy" };
        }
      }
      return (await tx.imports.resume(batch.id, batch.runNo, actor.membershipId))
        ? { status: "ok", runNo: batch.runNo + 1 }
        : { status: "not-stopped" };
    },
  );
  if (outcome.status === "ok" && outcome.runNo) {
    await enqueueChunk(actor.workspaceId, batch.id, outcome.runNo, 0, now, db);
  }
  return outcome.status === "ok" ? { status: "ok" } : outcome;
}

// ---- The job ----

/** A failure that belongs to one row's data, not to the connection or the server. */
function isRowError(error: unknown): boolean {
  if (error instanceof NotFoundError || error instanceof NameTakenError) return true;
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code: unknown }).code)
      : "";
  return /^P20\d\d$/.test(code);
}

export interface ChunkHooks {
  /** For tests: runs inside the transaction after the tasks are made and before the rows are settled. */
  afterTasks?: (made: number) => void | Promise<void>;
}

type ChunkEnd = "more" | "done" | "stopped";

/** Makes the tasks of the given rows and settles them; all inside `tx`. */
async function makeTasks(
  tx: ScopedData,
  actor: WorkActor,
  batch: ImportBatchRecord,
  rows: ImportRowRecord[],
  hooks: ChunkHooks,
): Promise<void> {
  const lookups = await importLookups(actor, tx);
  const settings = {
    mapping: batch.mapping as ImportMapping,
    dateOrder: batch.dateOrder ?? ("dmy" as const),
    fixes: decodeFixes(batch.fixes),
  };
  const earlier = new Map(
    (await tx.imports.earlierTasks(batch.fileSha256, batch.id)).map((e) => [e.rowNumber, e.taskId]),
  );
  const results: ImportRowResult[] = [];
  const ready: { row: ImportRowRecord; task: NonNullable<ReturnType<typeof checkImportRow>["task"]>; warning: string | null }[] = [];
  for (const row of rows) {
    const had = earlier.get(row.rowNumber);
    if (had) {
      results.push({ rowNumber: row.rowNumber, status: "ALREADY", taskId: had, reason: ALREADY });
      continue;
    }
    const check = checkImportRow(row, settings, lookups);
    if (check.state === "flagged" || !check.task) {
      results.push({ rowNumber: row.rowNumber, status: "SKIPPED", reason: check.reason ?? UNKNOWN_REASON });
      continue;
    }
    ready.push({ row, task: check.task, warning: check.reason });
  }

  if (ready.length > 0) {
    const first = await tx.tasks.reserveNumbers(ready.length);
    const drafts = ready.map(({ task }, index) =>
      newTaskFrom(task, { number: first + index, assignedById: actor.membershipId }),
    );
    const made = await tx.tasks.createMany(drafts);
    const idByNumber = new Map(made.map((m) => [m.number, m.id]));
    const entries: Parameters<ScopedData["activity"]["append"]>[0] = [];
    const tagByName = new Map<string, { id: string; name: string }>();
    for (const [index, { row, task, warning }] of ready.entries()) {
      const draft = drafts[index];
      const id = idByNumber.get(draft.number);
      if (!id) throw new Error("A task that was made has no id.");
      const names = {
        client: lookups.clients.find((c) => c.id === task.clientId)?.name ?? null,
        project: lookups.projects.find((p) => p.id === task.projectId)?.name ?? null,
        status: lookups.statuses.find((s) => s.id === task.statusId)?.name ?? "",
      };
      for (const change of changesBetween({}, logged(draft, names))) {
        entries.push({
          entityType: "task",
          entityId: id,
          actorId: actor.membershipId,
          source: "IMPORT",
          field: change.field,
          oldValue: change.oldValue,
          newValue: change.newValue,
        });
      }
      const { kept, dropped } = tagsFor(task.tags, IMPORT_TAGS_PER_TASK);
      for (const name of kept) {
        const key = name.toLowerCase();
        let tag = tagByName.get(key);
        if (!tag) {
          tag = await tx.tags.ensure(name);
          tagByName.set(key, tag);
        }
        await tx.tags.attach(id, tag.id);
        entries.push({
          entityType: "task",
          entityId: id,
          actorId: actor.membershipId,
          source: "IMPORT",
          field: "tag",
          oldValue: null,
          newValue: tag.name,
        });
      }
      results.push({
        rowNumber: row.rowNumber,
        status: "CREATED",
        taskId: id,
        reason: dropped > 0 ? TAGS_TRIMMED(IMPORT_TAGS_PER_TASK) : warning,
      });
    }
    await tx.activity.append(entries);
  }
  await hooks.afterTasks?.(ready.length);
  await tx.imports.settleRows(batch.id, results);
}

/**
 * One chunk, inside the transaction that holds the workspace lock: the person
 * who started the run is read as they are now, and a run whose person may no
 * longer import stops (nothing more is made). The notification tick does not
 * wait for any of this: it is another job.
 */
async function chunk(
  tx: ScopedData,
  workspaceId: string,
  batch: ImportBatchRecord,
  take: number,
  now: Date,
  hooks: ChunkHooks,
): Promise<ChunkEnd> {
  await tx.tasks.holdNumbering();
  const starter = batch.startedById ? await orNull(tx.members.hold(batch.startedById)) : null;
  if (!starter || starter.deactivatedAt !== null) {
    await tx.imports.stop(batch.id, batch.runNo, "deactivated");
    return "stopped";
  }
  const actor: WorkActor = { workspaceId, membershipId: starter.id, role: starter.role };
  if (scopeFor(actor.role, "import.manage") === "none") {
    await tx.imports.stop(batch.id, batch.runNo, "role");
    return "stopped";
  }
  const rows = await tx.imports.pendingRows(batch.id, take);
  if (rows.length === 0) {
    await tx.imports.finish(batch.id, now);
    return "done";
  }
  await makeTasks(tx, actor, batch, rows, hooks);
  // A short chunk was the last: the run ends in the transaction that made its tasks.
  if (rows.length < take) {
    await tx.imports.finish(batch.id, now);
    return "done";
  }
  return "more";
}

/**
 * The `import.run` job: one chunk of 200 rows, then the job for the next one.
 * A job that is not for the batch's current run (a resume made a newer one) or
 * for a batch that is no longer running does nothing.
 */
export function createImportRunHandler(hooks: ChunkHooks = {}): JobHandler {
  return async (job, { now, db }) => {
    const payload = readPayload(job.payload);
    const workspaceId = job.workspaceId;
    // A job that can never succeed is finished, not retried.
    if (!payload || !workspaceId) return;
    const data = forWorkspace({ workspaceId }, db);
    const batch = await data.imports.batch(payload.batchId);
    if (
      !batch ||
      batch.status !== "RUNNING" ||
      batch.runNo !== payload.runNo ||
      batch.stoppedReason !== null
    ) {
      return;
    }

    let end: ChunkEnd;
    try {
      end = await data.transaction((tx) =>
        chunk(tx, workspaceId, batch, IMPORT_CHUNK_SIZE, now, hooks),
      );
    } catch (error) {
      if (!isRowError(error)) throw error;
      // One row's data broke the chunk (and rolled it back): go one row at a
      // time, and record the row that cannot be saved instead of failing the run.
      end = "more";
      for (let step = 0; step < IMPORT_CHUNK_SIZE; step += 1) {
        const [next] = await data.imports.pendingRows(batch.id, 1);
        if (!next) {
          end = await data.transaction((tx) => chunk(tx, workspaceId, batch, 1, now, hooks));
          break;
        }
        try {
          end = await data.transaction((tx) => chunk(tx, workspaceId, batch, 1, now, hooks));
        } catch (rowError) {
          if (!isRowError(rowError)) throw rowError;
          await data.transaction((tx) =>
            tx.imports.settleRows(batch.id, [{ rowNumber: next.rowNumber, status: "FAILED", reason: FAILED }]),
          );
          end = "more";
        }
        if (end !== "more") break;
      }
    }
    if (end === "more") {
      await enqueueChunk(workspaceId, batch.id, batch.runNo, payload.seq + 1, now, db);
    }
  };
}

export const importRunHandler: JobHandler = createImportRunHandler();

// ---- The error report ----

export type ReportRead =
  | { status: "denied" }
  | { status: "not-found" }
  | { status: "ok"; fileName: string; csv: string; rows: number };

/**
 * The skipped and failed rows as CSV: the row number, the cells as the file had
 * them and the reason. Formula cells are written as text. Available while the
 * run goes on (the report so far) and after it.
 */
export async function buildImportReport(
  actor: WorkActor,
  batchId: unknown,
  db?: Db,
): Promise<ReportRead> {
  const found = await findBatch(actor, batchId, db);
  if (found.status === "denied") return found;
  if (found.status !== "ok" || found.batch.status === "MAPPED") return { status: "not-found" };
  const { batch } = found;
  const data = forWorkspace(actor, db);
  const rows: { rowNumber: number; cells: string[]; reason: string | null }[] = [];
  let after = 0;
  for (;;) {
    const page = await data.imports.rowsIn(batch.id, ["SKIPPED", "FAILED"], after, 1000);
    for (const row of page) rows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: row.reason });
    if (page.length < 1000) break;
    after = page[page.length - 1].rowNumber;
  }
  return {
    status: "ok",
    fileName: reportFileName(batch.fileName),
    csv: reportCsv(batch.headers, rows),
    rows: rows.length,
  };
}
