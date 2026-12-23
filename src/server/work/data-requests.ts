// Personal data requests (E11 S93): an Admin fulfils a person's request to see
// what the workspace holds about them (an access copy, made by a background job
// into the same kind of zip as S91's export) or to erase it. This file is the
// workspace side: who may, the list and the pages' views, starting a request,
// the download, and the access copy's job. What touches a person's account (the
// erasure itself, the access copy's records about them) is in
// src/server/identity/data-request-store.ts, reached through
// src/server/auth/data-requests.ts.
//
// Every function checks the actor itself; no Next.js imports.
import type { Readable } from "node:stream";
import { writeCsv } from "../../lib/tabular";
import {
  DATA_ACCESS_JOB,
  DATA_EXPIRE_JOB,
  DATA_JOB_GRACE_MS,
  DATA_LINK_MS,
  ERASED_NAME,
  accessJobKey,
  accessJobPrefix,
  accessReadme,
  accessZipName,
  choiceValue,
  expireJobKey,
  readPayload,
  readSummary,
  referenceOf,
  roleText,
  type AccessTable,
  type Eraser,
  type ErasureSummary,
  type SubjectChoice,
} from "../../lib/data-requests";
import { sizeText } from "../../lib/workspace-export";
import {
  forWorkspace,
  NameTakenError,
  type DataRequestRecord,
  type DataSubject,
  type ScopedData,
} from "../data";
import { zipStream, type ZipEntry } from "../export/zip";
import { enqueueJob, hasLiveJob, type JobHandler } from "../jobs";
import { logFailure } from "../log";
import { scopeFor } from "../policy/permissions";
import { defaultStorage, newStorageKey, type FileStorage } from "../storage";
import type { Db, WorkActor } from "./actor";
import { messageEraser } from "./message-eraser";
import { sentEraser } from "./sent-eraser";

const mayAccess = (actor: { role: WorkActor["role"] }) =>
  scopeFor(actor?.role, "dataRequest.access") === "all";
const mayErase = (actor: { role: WorkActor["role"] }) =>
  scopeFor(actor?.role, "dataRequest.erase") === "all";
/** Both rights, for the pages (the list, the start screen): Admin only today. */
const mayHandle = (actor: { role: WorkActor["role"] }) => mayAccess(actor) && mayErase(actor);

// ---- Erasers (D1) ----

// The messages people sent in (E10) and those the app sent out (S141) are here from
// the start, so no import can forget them.
const registry = new Map<string, Eraser>([
  [messageEraser.key, messageEraser],
  [sentEraser.key, sentEraser],
]);

/**
 * Registers a place that holds a person's data. It runs inside every erasure
 * and is counted on the summary. A key registered twice replaces the first.
 */
export function registerEraser(eraser: Eraser): void {
  registry.set(eraser.key, eraser);
}

/** The registered erasers, in the order they were registered. */
export function registeredErasers(): Eraser[] {
  return [...registry.values()];
}

// ---- What the pages show ----

export type Phase = "preparing" | "done" | "failed" | "expired";

export interface RequestRow {
  id: string;
  reference: string;
  kind: "ACCESS" | "ERASURE";
  kindText: string;
  phase: Phase;
  /** The person's name, or "Erased person". */
  person: string;
  /** "Member", "Client, Kapoor Interiors", or "Ref DR-0007" for an erased person. */
  detail: string;
  at: string;
  runBy: string;
}

export interface ListView {
  rows: RequestRow[];
  preparing: number;
  failed: number;
  workspaceName: string;
}

export type ListRead = { status: "denied" } | { status: "ok"; view: ListView };

/** Whether an access copy is still going to be made. */
async function beingMade(
  workspaceId: string,
  row: DataRequestRecord,
  now: Date,
  db?: Db,
): Promise<boolean> {
  if (row.kind === "ERASURE") {
    // It runs inside the request that asked for it, with no job: a while without a
    // change means that request died.
    return now.getTime() - row.updatedAt.getTime() < DATA_JOB_GRACE_MS;
  }
  return (
    now.getTime() - row.updatedAt.getTime() < DATA_JOB_GRACE_MS ||
    (await hasLiveJob(workspaceId, DATA_ACCESS_JOB, accessJobPrefix(row.id), now, db))
  );
}

async function phaseOf(
  workspaceId: string,
  row: DataRequestRecord,
  now: Date,
  db?: Db,
): Promise<{ phase: Phase; failure: DataRequestRecord["failure"] }> {
  switch (row.status) {
    case "DONE":
      return { phase: "done", failure: null };
    case "READY":
      return row.expiresAt && row.expiresAt > now
        ? { phase: "done", failure: null }
        : { phase: "expired", failure: null };
    case "EXPIRED":
      return { phase: "expired", failure: null };
    case "FAILED":
      return { phase: "failed", failure: row.failure ?? "other" };
    default:
      return (await beingMade(workspaceId, row, now, db))
        ? { phase: "preparing", failure: null }
        : // Its job is gone for good, or the request that ran it died: it never will finish.
          { phase: "failed", failure: "other" };
  }
}

const nameOf = (person: { name: string | null; email: string } | undefined) =>
  person ? person.name?.trim() || person.email : "An Admin";

interface Names {
  people: Map<string, { name: string | null; email: string }>;
  subjects: Map<string, DataSubject>;
  companies: Map<string, string>;
}

async function namesOf(data: ScopedData): Promise<Names> {
  const [people, subjects, clients] = await Promise.all([
    data.members.people(),
    data.dataRequests.subjects(),
    data.clients.list(),
  ]);
  return {
    people: new Map(people.map((p) => [p.id, p])),
    subjects: new Map(subjects.map((s) => [choiceValue(s.kind, s.id), s])),
    companies: new Map(clients.map((c) => [c.id, c.name])),
  };
}

/** The person a request is about, as the pages say it. */
function subjectOf(row: DataRequestRecord, names: Names) {
  const found = names.subjects.get(
    row.subjectMembershipId
      ? choiceValue("member", row.subjectMembershipId)
      : choiceValue("invited", row.subjectInvitationId ?? ""),
  );
  const erased = !found || found.erased;
  const invited = row.subjectInvitationId !== null;
  const company = found?.clientId ? (names.companies.get(found.clientId) ?? null) : null;
  return {
    found: erased ? undefined : found,
    erased,
    name: erased ? ERASED_NAME : found.name?.trim() || found.email,
    role: roleText(row.subjectRole, { invited, company }),
  };
}

function rowOf(
  row: DataRequestRecord,
  phase: Phase,
  names: Names,
  actor: WorkActor,
): RequestRow {
  const subject = subjectOf(row, names);
  return {
    id: row.id,
    reference: referenceOf(row.number),
    kind: row.kind,
    kindText: row.kind === "ACCESS" ? "Access copy" : "Erasure",
    phase,
    person: subject.name,
    detail: subject.erased ? `Ref ${referenceOf(row.number)}` : subject.role,
    at: row.createdAt.toISOString(),
    runBy:
      row.requestedById === actor.membershipId
        ? "You"
        : nameOf(names.people.get(row.requestedById)),
  };
}

/** The list of requests, newest first. */
export async function openDataRequests(
  actor: WorkActor,
  workspaceName: string,
  db?: Db,
  now: Date = new Date(),
): Promise<ListRead> {
  if (!mayHandle(actor)) return { status: "denied" };
  const data = forWorkspace(actor, db);
  const [records, names] = await Promise.all([data.dataRequests.list(), namesOf(data)]);
  const rows: RequestRow[] = [];
  for (const record of records) {
    const { phase } = await phaseOf(actor.workspaceId, record, now, db);
    rows.push(rowOf(record, phase, names, actor));
  }
  return {
    status: "ok",
    view: {
      rows,
      preparing: rows.filter((r) => r.phase === "preparing").length,
      failed: rows.filter((r) => r.phase === "failed").length,
      workspaceName,
    },
  };
}

// ---- Starting ----

export interface StartView {
  workspaceName: string;
  choices: SubjectChoice[];
}

export type StartRead = { status: "denied" } | { status: "ok"; view: StartView };

/** Why this person cannot be erased, from what the workspace shows (the server checks again). */
function refusalOf(
  subject: DataSubject,
  actor: WorkActor,
  subjects: readonly DataSubject[],
): "self" | "last-admin" | null {
  if (subject.kind !== "member") return null;
  const active = (s: DataSubject) =>
    s.kind === "member" && s.role === "ADMIN" && s.deactivatedAt === null && !s.erased;
  // The last Admin is said first: an Admin asking for themself in a workspace of one
  // needs "make someone else an Admin", not "ask another Admin".
  if (active(subject) && !subjects.some((s) => s.id !== subject.id && active(s))) return "last-admin";
  if (subject.id === actor.membershipId) return "self";
  return null;
}

/** Everyone who can be chosen: members (client users too), and people invited who have not joined. */
export async function openStartRequest(
  actor: WorkActor,
  workspaceName: string,
  db?: Db,
): Promise<StartRead> {
  if (!mayHandle(actor)) return { status: "denied" };
  const data = forWorkspace(actor, db);
  const [subjects, clients] = await Promise.all([data.dataRequests.subjects(), data.clients.list()]);
  const companies = new Map(clients.map((c) => [c.id, c.name]));
  const choices = subjects
    .filter((s) => !s.erased)
    .map((s): SubjectChoice => ({
      value: choiceValue(s.kind, s.id),
      name: s.name,
      email: s.email,
      roleText: roleText(s.role, {
        invited: s.kind === "invited",
        company: s.clientId ? (companies.get(s.clientId) ?? null) : null,
      }),
      you: s.kind === "member" && s.id === actor.membershipId,
      erasable: refusalOf(s, actor, subjects),
    }));
  return { status: "ok", view: { workspaceName, choices } };
}

export type BeginOutcome =
  | { status: "denied" }
  /** Not in this workspace (or an id that makes no sense): the same answer for both. */
  | { status: "not-found" }
  /** Their data was erased already. */
  | { status: "already" }
  | { status: "self" }
  | { status: "last-admin" }
  | { status: "busy" }
  | { status: "ok"; id: string };

type Chosen = { kind: "member" | "invited"; id: string };

/**
 * Adds a request for one person. An erasure that the rules refuse (yourself, the
 * last Admin) is refused here as well as on the start screen, so a stale page
 * cannot get past it; the store checks once more when it runs.
 */
async function begin(
  actor: WorkActor,
  kind: "ACCESS" | "ERASURE",
  chosen: Chosen,
  db: Db,
): Promise<BeginOutcome> {
  const allowed = kind === "ACCESS" ? mayAccess(actor) : mayErase(actor);
  if (!allowed) return { status: "denied" };
  const data = forWorkspace(actor, db);
  try {
    return await data.transaction(async (tx): Promise<BeginOutcome> => {
      // Requests take turns, so that two never get the same number.
      await tx.tasks.holdNumbering();
      const asking = await tx.members.hold(actor.membershipId);
      if (
        !asking ||
        asking.deactivatedAt !== null ||
        asking.role !== actor.role ||
        !(kind === "ACCESS" ? mayAccess(asking) : mayErase(asking))
      ) {
        return { status: "denied" };
      }
      const subjects = await tx.dataRequests.subjects();
      const subject = subjects.find((s) => s.kind === chosen.kind && s.id === chosen.id);
      if (!subject) return { status: "not-found" };
      if (subject.erased) return { status: kind === "ACCESS" ? "not-found" : "already" };
      if (kind === "ERASURE") {
        const refused = refusalOf(subject, actor, subjects);
        if (refused) return { status: refused };
      }
      const made = await tx.dataRequests.begin({
        kind,
        requestedById: actor.membershipId,
        subject: { kind: subject.kind, id: subject.id, role: subject.role },
      });
      return { status: "ok", id: made.id };
    });
  } catch (error) {
    if (error instanceof NameTakenError) return { status: "busy" };
    throw error;
  }
}

/** Starts an access copy and queues the job that makes it. */
export async function startAccessRequest(
  actor: WorkActor,
  chosen: Chosen,
  db?: Db,
  now: Date = new Date(),
): Promise<BeginOutcome> {
  const outcome = await begin(actor, "ACCESS", chosen, db);
  if (outcome.status !== "ok") return outcome;
  // After the commit: a crash before this leaves a PREPARING request with no job,
  // which the page shows as stopped and Try again replaces.
  await queueAccess(actor.workspaceId, outcome.id, now, db);
  return outcome;
}

async function queueAccess(workspaceId: string, requestId: string, now: Date, db?: Db) {
  await enqueueJob(
    {
      kind: DATA_ACCESS_JOB,
      dedupeKey: accessJobKey(requestId, now),
      runAt: now,
      payload: { requestId },
      workspaceId,
    },
    db,
  );
}

/** Adds an erasure request. The erasure itself is run by src/server/auth/data-requests.ts. */
export function startErasureRequest(actor: WorkActor, chosen: Chosen, db?: Db) {
  return begin(actor, "ERASURE", chosen, db);
}

export type RetryOutcome =
  | { status: "denied" }
  | { status: "not-found" }
  /** It is not stopped. */
  | { status: "not-failed" }
  | { status: "ok"; request: DataRequestRecord };

/**
 * Try again: a FAILED request goes back to PREPARING. An access copy gets a new
 * job; an erasure is run again by the caller (which asks for the typed email).
 */
export async function reopenRequest(
  actor: WorkActor,
  id: unknown,
  db?: Db,
  now: Date = new Date(),
): Promise<RetryOutcome> {
  if (!mayHandle(actor)) return { status: "denied" };
  if (typeof id !== "string" || id === "") return { status: "not-found" };
  const data = forWorkspace(actor, db);
  const found = await data.dataRequests.get(id);
  if (!found) return { status: "not-found" };
  const shown = (await phaseOf(actor.workspaceId, found, now, db)).phase;
  if (shown !== "failed") return { status: "not-failed" };
  if (found.status === "PREPARING") {
    // Its job is gone: the stale one is failed first, so that the retry starts clean.
    await data.dataRequests.fail(found.id, "other", now);
  }
  if (!(await data.dataRequests.retry(found.id, now))) return { status: "not-failed" };
  if (found.kind === "ACCESS") await queueAccess(actor.workspaceId, found.id, now, db);
  const reopened = await data.dataRequests.get(found.id);
  return reopened ? { status: "ok", request: reopened } : { status: "not-found" };
}

/** An erasure that stopped: recorded as FAILED, where it stopped. Nothing it did stays. */
export async function failRequest(
  actor: { workspaceId: string },
  id: string,
  failure: "account" | "comments" | "records" | "other",
  db?: Db,
  now: Date = new Date(),
): Promise<void> {
  await forWorkspace(actor, db).dataRequests.fail(id, failure, now);
}

// ---- One request ----

export interface DetailView {
  id: string;
  reference: string;
  kind: "ACCESS" | "ERASURE";
  phase: Phase;
  person: string;
  /** "Member", "Client, Kapoor Interiors". */
  role: string;
  erased: boolean;
  /** The person's email, only while there is something to confirm (a stopped or running erasure). */
  confirmEmail: string | null;
  runBy: string;
  mine: boolean;
  startedAt: string;
  finishedAt: string | null;
  expiresAt: string | null;
  fileName: string | null;
  sizeText: string | null;
  contains: string | null;
  step: "gathering" | "writing" | "packing";
  progress: number;
  failure: "account" | "comments" | "records" | "other" | null;
  summary: ErasureSummary | null;
}

export type DetailRead =
  | { status: "denied" }
  | { status: "not-found" }
  | { status: "ok"; view: DetailView };

const plural = (n: number, one: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;

/** One request: while it runs, when it is done, and when it failed. */
export async function openDataRequest(
  actor: WorkActor,
  id: unknown,
  db?: Db,
  now: Date = new Date(),
): Promise<DetailRead> {
  if (!mayHandle(actor)) return { status: "denied" };
  if (typeof id !== "string" || id === "") return { status: "not-found" };
  const data = forWorkspace(actor, db);
  const row = await data.dataRequests.get(id);
  if (!row) return { status: "not-found" };
  const [{ phase, failure }, names] = await Promise.all([
    phaseOf(actor.workspaceId, row, now, db),
    namesOf(data),
  ]);
  const subject = subjectOf(row, names);
  const finished = row.status === "READY" || row.status === "EXPIRED";
  return {
    status: "ok",
    view: {
      id: row.id,
      reference: referenceOf(row.number),
      kind: row.kind,
      phase,
      person: subject.name,
      role: subject.role,
      erased: subject.erased,
      confirmEmail:
        row.kind === "ERASURE" && phase !== "done" && subject.found ? subject.found.email : null,
      runBy:
        row.requestedById === actor.membershipId
          ? `You (${nameOf(names.people.get(row.requestedById))})`
          : nameOf(names.people.get(row.requestedById)),
      mine: row.requestedById === actor.membershipId,
      startedAt: row.createdAt.toISOString(),
      finishedAt: row.finishedAt?.toISOString() ?? null,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      fileName: finished ? row.fileName : null,
      sizeText: finished && row.size !== null ? sizeText(row.size) : null,
      contains:
        finished && row.tableCount !== null && row.recordCount !== null
          ? `${plural(row.tableCount, "spreadsheet")}, ${plural(row.recordCount, "record")}`
          : null,
      step: row.step,
      progress: row.progress,
      failure: phase === "failed" ? failure : null,
      summary: row.kind === "ERASURE" && row.status === "DONE" ? readSummary(row.summary) : null,
    },
  };
}

// ---- Downloading ----

export type DownloadOutcome =
  /** Every refusal reads alike: no request, not yours, not an Admin, expired, file gone. */
  | { status: "unavailable" }
  | { status: "ok"; fileName: string; size: number; content: Readable };

/** Checks the Admin, the workspace and the time, and opens the file. */
export async function openDataRequestDownload(
  actor: WorkActor,
  id: unknown,
  db?: Db,
  now: Date = new Date(),
  storage?: FileStorage,
): Promise<DownloadOutcome> {
  if (!mayAccess(actor) || typeof id !== "string" || id === "") return { status: "unavailable" };
  const row = await forWorkspace(actor, db).dataRequests.get(id);
  if (
    !row ||
    row.kind !== "ACCESS" ||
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
    logFailure("data-request-read-failed", error);
    return { status: "unavailable" };
  }
}

// ---- The jobs ----

async function removeFile(storage: FileStorage, key: string) {
  try {
    await storage.delete(key);
  } catch (error) {
    logFailure("data-request-delete-failed", error);
  }
}

export interface AccessDeps {
  storage?: FileStorage;
  /** The records about one person (src/server/identity); null if they are not in the workspace. */
  gather: (
    workspaceId: string,
    subject: { kind: "member" | "invited"; id: string },
    db: Db,
  ) => Promise<AccessTable[] | null>;
  hooks?: {
    /** For tests: runs after the records are gathered, before the zip is written. */
    afterGather?: () => void | Promise<void>;
  };
}

const encoder = new TextEncoder();

/**
 * The `dataRequest.access` job: gathers the records about one person and keeps
 * them as a zip (README, data.json and a CSV for each kind of record). A job
 * that is not for a PREPARING access copy does nothing. A failure ends the
 * request as FAILED with no file kept; it is not retried, because the page
 * offers Try again.
 */
export function createAccessHandler({ storage, gather, hooks = {} }: AccessDeps): JobHandler {
  return async (job, { now, db }) => {
    const payload = readPayload(job.payload);
    const workspaceId = job.workspaceId;
    if (!payload || !workspaceId) return;
    const data = forWorkspace({ workspaceId }, db);
    const row = await data.dataRequests.get(payload.requestId);
    if (!row || row.kind !== "ACCESS" || row.status !== "PREPARING") return;
    const files = storage ?? defaultStorage();
    const key = newStorageKey();
    try {
      const [{ name: workspaceName }, names, people] = await Promise.all([
        data.workspace.get(),
        namesOf(data),
        data.members.people(),
      ]);
      const askerMember = people.find((p) => p.id === row.requestedById);
      // The copy is made under the rights of the Admin who asked.
      if (!askerMember || askerMember.deactivatedAt !== null || !mayAccess(askerMember)) {
        throw new Error("The Admin who asked can no longer make access copies.");
      }
      const chosen = row.subjectMembershipId
        ? ({ kind: "member", id: row.subjectMembershipId } as const)
        : ({ kind: "invited", id: row.subjectInvitationId ?? "" } as const);
      const found = names.subjects.get(choiceValue(chosen.kind, chosen.id));
      if (!found || found.erased) throw new Error("The person is no longer in the workspace.");
      const tables = await gather(workspaceId, chosen, db);
      if (!tables) throw new Error("The person is no longer in the workspace.");
      await data.dataRequests.progress(row.id, { step: "gathering", progress: 40 });
      await hooks.afterGather?.();
      const tally = { tables: tables.length, records: tables.reduce((n, t) => n + t.rows.length, 0) };
      await data.dataRequests.progress(row.id, { step: "writing", progress: 60 });
      await files.write(
        key,
        zipStream(
          accessEntries(
            tables,
            now,
            accessReadme({
              workspaceName,
              person: nameOf(found),
              madeAt: now,
              requestedBy: nameOf(askerMember),
              tables: tables.map((t) => ({ file: t.file, label: t.label, count: t.rows.length })),
            }),
            workspaceName,
          ),
        ),
      );
      await data.dataRequests.progress(row.id, { step: "packing", progress: 90 });
      const { size, content } = await files.read(key);
      content.destroy();
      const expiresAt = new Date(now.getTime() + DATA_LINK_MS);
      // Before the file is made live: if the request is gone by then the job does nothing.
      await enqueueJob(
        {
          kind: DATA_EXPIRE_JOB,
          dedupeKey: expireJobKey(row.id),
          runAt: expiresAt,
          payload: { requestId: row.id },
          workspaceId,
        },
        db,
      );
      const kept = await data.dataRequests.finish(row.id, {
        fileName: accessZipName(found, now),
        size,
        storageKey: key,
        tableCount: tally.tables,
        recordCount: tally.records,
        finishedAt: now,
        expiresAt,
      });
      if (!kept) await removeFile(files, key);
    } catch (error) {
      logFailure("data-request-access-failed", error);
      await removeFile(files, key);
      await data.dataRequests.fail(row.id, "other", now);
    }
  };
}

/** The entries of an access copy: the README, data.json and one CSV for each table. */
async function* accessEntries(
  tables: AccessTable[],
  now: Date,
  readme: string,
  workspaceName: string,
): AsyncGenerator<ZipEntry> {
  yield { name: "README.txt", modified: now, data: [encoder.encode(readme)] };
  for (const table of tables) {
    const lines = table.rows.map((row) => table.columns.map((column) => cellOf(row[column])));
    yield {
      name: `csv/${table.file}.csv`,
      modified: now,
      data: [encoder.encode(writeCsv([table.columns, ...lines]))],
    };
  }
  yield {
    name: "data.json",
    modified: now,
    data: [
      encoder.encode(
        JSON.stringify({
          workspace: workspaceName,
          madeAt: now.toISOString(),
          tables: Object.fromEntries(tables.map((t) => [t.file, t.rows])),
        }),
      ),
    ],
  };
}

function cellOf(value: unknown): string | number {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** The `dataRequest.expire` job: deletes the file of an access copy whose 24 hours are over. */
export function createExpireHandler({ storage }: { storage?: FileStorage } = {}): JobHandler {
  return async (job, { now, db }) => {
    const payload = readPayload(job.payload);
    const workspaceId = job.workspaceId;
    if (!payload || !workspaceId) return;
    const gone = await forWorkspace({ workspaceId }, db).dataRequests.expireDue(payload.requestId, now);
    if (gone?.storageKey) await removeFile(storage ?? defaultStorage(), gone.storageKey);
  };
}

export const dataRequestExpireHandler: JobHandler = createExpireHandler();
