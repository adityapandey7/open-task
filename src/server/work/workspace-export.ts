// Export all workspace data (E11 S91). An Admin asks; the `export.workspace`
// job reads every table of the workspace a page at a time and writes one zip
// into file storage: a CSV for each table, `data.json`, a README and the
// uploaded files. The zip can be downloaded for 24 hours, by a signed-in Admin
// of this workspace only; the `export.expire` job removes it afterwards, and the
// download route checks the time itself on every request.
//
// Every function checks the actor itself; no Next.js imports. Members' names and
// emails are in the file; a phone number only for the Admin who asked.
import type { Readable } from "node:stream";
import { writeCsv } from "../../lib/tabular";
import {
  EXPORT_EXPIRE_JOB,
  EXPORT_JOB_GRACE_MS,
  EXPORT_LINK_MS,
  EXPORT_MAX_BYTES,
  EXPORT_PAGE_ROWS,
  EXPORT_TABLES,
  EXPORT_WORKSPACE_JOB,
  containsText,
  exportColumns,
  exportJobKey,
  exportZipName,
  expireJobKey,
  filePath,
  lineOf,
  readPayload,
  readmeText,
  referenceOf,
  shapeRow,
  sizeText,
  type ExportModel,
} from "../../lib/workspace-export";
import {
  exportScalars,
  forWorkspace,
  NameTakenError,
  type ScopedData,
  type WorkspaceExportRecord,
} from "../data";
import { zipStream, type ZipEntry } from "../export/zip";
import { enqueueJob, hasLiveJob, type JobHandler } from "../jobs";
import { logFailure } from "../log";
import { scopeFor } from "../policy/permissions";
import { defaultStorage, newStorageKey, type FileStorage } from "../storage";
import type { Db, WorkActor } from "./actor";

const mayExport = (actor: { role: WorkActor["role"] }) =>
  scopeFor(actor?.role, "workspaceExport.manage") === "all";

const nameOf = (person: { name: string | null; email: string } | undefined) =>
  person ? person.name?.trim() || person.email : null;

/** An uploaded file the export could not read. */
export class FilesUnreadableError extends Error {
  constructor() {
    super("An uploaded file could not be read.");
    this.name = "FilesUnreadableError";
  }
}

/** Whether a PREPARING export is still going to be made: a job of it exists, or it was only just asked for. */
async function beingMade(
  workspaceId: string,
  row: WorkspaceExportRecord,
  now: Date,
  db?: Db,
): Promise<boolean> {
  return (
    now.getTime() - row.createdAt.getTime() < EXPORT_JOB_GRACE_MS ||
    (await hasLiveJob(workspaceId, EXPORT_WORKSPACE_JOB, exportJobKey(row.id), now, db))
  );
}

// ---- What the page shows ----

export type ExportPhase = "idle" | "preparing" | "ready" | "expired" | "failed";

export interface ExportView {
  phase: ExportPhase;
  id: string | null;
  /** Who asked, by name; "You" is for the page to say (`mine`). */
  requestedBy: string | null;
  mine: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  expiresAt: string | null;
  fileName: string | null;
  size: number | null;
  sizeText: string | null;
  contains: string | null;
  step: "records" | "files" | "packing";
  progress: number;
  filesDone: number;
  filesTotal: number;
  failure: "files" | "other" | null;
  reference: string | null;
  /** Another Admin's export is being made (the request button waits). */
  workspaceName: string;
}

export type ExportRead =
  | { status: "denied" }
  | { status: "ok"; view: ExportView };

async function viewOf(
  actor: WorkActor,
  workspaceName: string,
  data: ScopedData,
  row: WorkspaceExportRecord | null,
  now: Date,
  db?: Db,
): Promise<ExportView> {
  const blank: ExportView = {
    phase: "idle",
    id: null,
    requestedBy: null,
    mine: false,
    startedAt: null,
    finishedAt: null,
    expiresAt: null,
    fileName: null,
    size: null,
    sizeText: null,
    contains: null,
    step: "records",
    progress: 0,
    filesDone: 0,
    filesTotal: 0,
    failure: null,
    reference: null,
    workspaceName,
  };
  if (!row) return blank;
  const people = await data.members.people();
  let phase: ExportPhase;
  let failure = row.failure;
  if (row.status === "READY") {
    phase = row.expiresAt && row.expiresAt > now ? "ready" : "expired";
  } else if (row.status === "EXPIRED") {
    phase = "expired";
  } else if (row.status === "FAILED") {
    phase = "failed";
  } else if (await beingMade(actor.workspaceId, row, now, db)) {
    phase = "preparing";
  } else {
    // The jobs gave up or never came: shown as stopped, and a new request replaces it.
    phase = "failed";
    failure ??= "other";
  }
  const finished = phase === "ready" || phase === "expired";
  return {
    ...blank,
    phase,
    id: row.id,
    requestedBy: nameOf(people.find((p) => p.id === row.requestedById)),
    mine: row.requestedById === actor.membershipId,
    startedAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    fileName: finished ? row.fileName : null,
    size: finished ? row.size : null,
    sizeText: finished && row.size !== null ? sizeText(row.size) : null,
    contains:
      finished && row.tableCount !== null && row.recordCount !== null && row.fileCount !== null
        ? containsText(row.tableCount, row.recordCount, row.fileCount)
        : null,
    step: row.step,
    progress: row.progress,
    filesDone: row.filesDone,
    filesTotal: row.filesTotal,
    failure: phase === "failed" ? failure : null,
    reference: phase === "failed" ? referenceOf(row.id) : null,
  };
}

/** The Export page as it opens, and what it asks again every few seconds. */
export async function openWorkspaceExport(
  actor: WorkActor,
  workspaceName: string,
  db?: Db,
  now: Date = new Date(),
): Promise<ExportRead> {
  if (!mayExport(actor)) return { status: "denied" };
  const data = forWorkspace(actor, db);
  const row = await data.exports.latest();
  return { status: "ok", view: await viewOf(actor, workspaceName, data, row, now, db) };
}

// ---- Asking ----

export type RequestOutcome =
  | { status: "denied" }
  /** An export is being made already. */
  | { status: "busy" }
  | { status: "ok"; id: string };

/**
 * Starts an export, or replaces the READY one (its file is deleted). Two asks
 * make one export: the second finds the first PREPARING and is told "busy".
 */
export async function requestWorkspaceExport(
  actor: WorkActor,
  db?: Db,
  now: Date = new Date(),
  storage?: FileStorage,
): Promise<RequestOutcome> {
  if (!mayExport(actor)) return { status: "denied" };
  const data = forWorkspace(actor, db);
  let replaced: string | null = null;
  let outcome: RequestOutcome;
  try {
    outcome = await data.transaction(async (tx): Promise<RequestOutcome> => {
      // Asks take turns, as starts of an import do.
      await tx.tasks.holdNumbering();
      const asking = await tx.members.hold(actor.membershipId);
      if (
        !asking ||
        asking.deactivatedAt !== null ||
        asking.role !== actor.role ||
        !mayExport(asking)
      ) {
        return { status: "denied" };
      }
      const live = await tx.exports.live();
      if (live?.status === "PREPARING") {
        if (await beingMade(actor.workspaceId, live, now, db)) {
          return { status: "busy" };
        }
        // Its jobs are gone for good: it never will finish.
        await tx.exports.fail(live.id, "other", now);
      } else if (live) {
        replaced = (await tx.exports.retire(live.id))?.storageKey ?? null;
      }
      const made = await tx.exports.begin(actor.membershipId);
      return { status: "ok", id: made.id };
    });
  } catch (error) {
    if (error instanceof NameTakenError) return { status: "busy" };
    throw error;
  }
  if (outcome.status !== "ok") return outcome;
  // After the commit: a crash before this leaves a PREPARING export with no job,
  // which the page shows as stopped and a new request replaces.
  await enqueueJob(
    {
      kind: EXPORT_WORKSPACE_JOB,
      dedupeKey: exportJobKey(outcome.id),
      runAt: now,
      payload: { exportId: outcome.id },
      workspaceId: actor.workspaceId,
    },
    db,
  );
  if (replaced) await removeFile(storage ?? defaultStorage(), replaced);
  return outcome;
}

async function removeFile(storage: FileStorage, key: string) {
  try {
    await storage.delete(key);
  } catch (error) {
    logFailure("workspace-export-delete-failed", error);
  }
}

// ---- Downloading ----

export type DownloadOutcome =
  /** Every refusal reads alike: no export, not yours, not an Admin, expired, file gone. */
  | { status: "unavailable" }
  | {
      status: "ok";
      fileName: string;
      size: number;
      content: Readable;
    };

/** Checks the Admin, the workspace and the time, and opens the file. */
export async function openWorkspaceDownload(
  actor: WorkActor,
  id: unknown,
  db?: Db,
  now: Date = new Date(),
  storage?: FileStorage,
): Promise<DownloadOutcome> {
  if (!mayExport(actor) || typeof id !== "string" || id === "") {
    return { status: "unavailable" };
  }
  const row = await forWorkspace(actor, db).exports.get(id);
  if (
    !row ||
    row.status !== "READY" ||
    !row.storageKey ||
    !row.fileName ||
    !row.expiresAt ||
    row.expiresAt <= now
  ) {
    return { status: "unavailable" };
  }
  try {
    const file = await (storage ?? defaultStorage()).read(row.storageKey);
    return { status: "ok", fileName: row.fileName, size: file.size, content: file.content };
  } catch (error) {
    logFailure("workspace-export-read-failed", error);
    return { status: "unavailable" };
  }
}

// ---- The jobs ----

export interface ExportHooks {
  /** For tests: runs between two tables. */
  afterTable?: (model: ExportModel) => void | Promise<void>;
}

interface Deps {
  storage?: FileStorage;
  hooks?: ExportHooks;
}

const BOM_LESS = (rows: readonly (readonly (string | number)[])[]) => writeCsv(rows).slice(1);
const encoder = new TextEncoder();

/** The pages of a table, read in id order. */
async function* pagesOf(data: ScopedData, model: ExportModel) {
  let after: string | null = null;
  for (;;) {
    const page: Record<string, unknown>[] = await data.exports.page(model, after, EXPORT_PAGE_ROWS);
    if (page.length > 0) yield page;
    if (page.length < EXPORT_PAGE_ROWS) return;
    after = String(page[page.length - 1].id);
  }
}

/** Every record of every table and every file, as the entries of the zip. */
async function* entriesOf(
  data: ScopedData,
  storage: FileStorage,
  row: WorkspaceExportRecord,
  workspaceName: string,
  requester: string,
  now: Date,
  hooks: ExportHooks,
  tally: { records: number; tables: number; files: number },
): AsyncGenerator<ZipEntry> {
  const context = { requesterId: row.requestedById };
  const counts = new Map<ExportModel, number>();
  for (const table of EXPORT_TABLES) counts.set(table.model, await data.exports.count(table.model));
  const filesTotal = await data.exports.fileCount();
  const state = (step: "records" | "files" | "packing", progress: number, filesDone = 0) =>
    data.exports.progress(row.id, { step, progress, filesDone, filesTotal });
  const tableShare = 45 / EXPORT_TABLES.length;

  await state("records", 2);
  yield {
    name: "README.txt",
    modified: now,
    data: [
      encoder.encode(
        readmeText({
          workspaceName,
          exportedAt: now,
          requestedBy: requester,
          tables: EXPORT_TABLES.map((t) => ({ file: t.file, label: t.label, count: counts.get(t.model) ?? 0 })),
          fileCount: filesTotal,
        }),
      ),
    ],
  };

  for (const [index, table] of EXPORT_TABLES.entries()) {
    const columns = exportColumns(table.model, exportScalars(table.model));
    yield {
      name: `csv/${table.file}.csv`,
      modified: now,
      data: (async function* () {
        yield encoder.encode(writeCsv([columns]));
        for await (const page of pagesOf(data, table.model)) {
          const lines = page.map((record) => lineOf(columns, shapeRow(table.model, record, context)));
          tally.records += page.length;
          yield encoder.encode(BOM_LESS(lines));
        }
      })(),
    };
    tally.tables += 1;
    await hooks.afterTable?.(table.model);
    await state("records", 2 + tableShare * (index + 1));
  }

  yield {
    name: "data.json",
    modified: now,
    data: (async function* () {
      yield encoder.encode(
        `{"workspace":${JSON.stringify(workspaceName)},"exportedAt":${JSON.stringify(now.toISOString())},"tables":{`,
      );
      for (const [index, table] of EXPORT_TABLES.entries()) {
        yield encoder.encode(`${index > 0 ? "," : ""}${JSON.stringify(table.file)}:[`);
        let first = true;
        for await (const page of pagesOf(data, table.model)) {
          const text = page
            .map((record) => JSON.stringify(shapeRow(table.model, record, context)))
            .join(",");
          yield encoder.encode(`${first ? "" : ","}${text}`);
          first = false;
        }
        yield encoder.encode("]");
      }
      yield encoder.encode("}}");
    })(),
  };
  await state("files", 50);

  let after: string | null = null;
  let done = 0;
  for (;;) {
    const page: { id: string; fileName: string; storageKey: string }[] = await data.exports.files(after, 50);
    for (const file of page) {
      let stored;
      try {
        stored = await storage.read(file.storageKey);
      } catch {
        throw new FilesUnreadableError();
      }
      const content = stored.content;
      yield {
        name: filePath(file.id, file.fileName),
        modified: now,
        data: (async function* () {
          try {
            for await (const chunk of content) yield chunk as Uint8Array;
          } catch {
            throw new FilesUnreadableError();
          } finally {
            content.destroy();
          }
        })(),
      };
      done += 1;
      tally.files += 1;
      if (done % 10 === 0) await state("files", 50 + (45 * done) / Math.max(1, filesTotal), done);
    }
    if (page.length < 50) break;
    after = page[page.length - 1].id;
  }
  await state("packing", 95, done);
}

/**
 * The `export.workspace` job: builds the zip and keeps it. A job that is not
 * for a PREPARING export does nothing. A failure ends the export as FAILED (no
 * file is kept), with a plain reason; it is not retried, because the page
 * offers Try again, and a second run would only meet the same problem.
 */
export function createExportHandler({ storage, hooks = {} }: Deps = {}): JobHandler {
  return async (job, { now, db }) => {
    const payload = readPayload(job.payload);
    const workspaceId = job.workspaceId;
    if (!payload || !workspaceId) return;
    const data = forWorkspace({ workspaceId }, db);
    const row = await data.exports.get(payload.exportId);
    if (!row || row.status !== "PREPARING") return;
    const files = storage ?? defaultStorage();
    const key = newStorageKey();
    try {
      const [{ name: workspaceName }, people] = await Promise.all([
        data.workspace.get(),
        data.members.people(),
      ]);
      const asker = people.find((p) => p.id === row.requestedById);
      // The export runs under the rights of the Admin who asked.
      if (!asker || asker.deactivatedAt !== null || !mayExport(asker)) {
        throw new Error("The Admin who asked can no longer export.");
      }
      const tally = { records: 0, tables: 0, files: 0 };
      await files.write(
        key,
        zipStream(
          entriesOf(data, files, row, workspaceName, nameOf(asker) ?? "an Admin", now, hooks, tally),
        ),
      );
      const { size, content } = await files.read(key);
      content.destroy();
      if (size > EXPORT_MAX_BYTES) throw new Error("The export is too large for one file.");
      const expiresAt = new Date(now.getTime() + EXPORT_LINK_MS);
      // Before the file is made live: if the export is gone by then the job does nothing.
      await enqueueJob(
        {
          kind: EXPORT_EXPIRE_JOB,
          dedupeKey: expireJobKey(row.id),
          runAt: expiresAt,
          payload: { exportId: row.id },
          workspaceId,
        },
        db,
      );
      const kept = await data.exports.finish(row.id, {
        fileName: exportZipName(workspaceName, now),
        size,
        storageKey: key,
        tableCount: tally.tables,
        recordCount: tally.records,
        fileCount: tally.files,
        finishedAt: now,
        expiresAt,
      });
      if (!kept) await removeFile(files, key);
    } catch (error) {
      logFailure("workspace-export-failed", error);
      await removeFile(files, key);
      await data.exports.fail(
        row.id,
        error instanceof FilesUnreadableError ? "files" : "other",
        now,
      );
    }
  };
}

export const workspaceExportHandler: JobHandler = createExportHandler();

/** The `export.expire` job: deletes the file of an export whose 24 hours are over. */
export function createExpireHandler({ storage }: Deps = {}): JobHandler {
  return async (job, { now, db }) => {
    const payload = readPayload(job.payload);
    const workspaceId = job.workspaceId;
    if (!payload || !workspaceId) return;
    const gone = await forWorkspace({ workspaceId }, db).exports.expireDue(payload.exportId, now);
    if (gone?.storageKey) await removeFile(storage ?? defaultStorage(), gone.storageKey);
  };
}

export const workspaceExpireHandler: JobHandler = createExpireHandler();
