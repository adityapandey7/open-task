// A task's deliverable versions (S21, S22, S34): files and links that append, so
// that earlier ones stay viewable. Every function checks the actor itself. A
// file is kept in storage under a key made here, and is only reached through
// the task it belongs to. No Next.js imports.
import {
  checkLink,
  cleanFileName,
  extensionOf,
  FILE_TYPES,
  MAX_FILE_BYTES,
  tooLarge,
  TYPE_NOT_ALLOWED,
  type FileExtension,
} from "../../lib/deliverable";
import {
  latestRequest,
  nextVersionNumber,
  removalBlock,
  type RemovalBlock,
} from "../../lib/deliverable-versions";
import { localFullDay, moment } from "../../lib/dates";
import { taskNumber } from "../../lib/task";
import {
  forWorkspace,
  type ApprovalRecord,
  type DeliverableRecord,
  type DeliverableRow,
  type NewDeliverable,
} from "../data";
import { logFailure } from "../log";
import { can } from "../policy/permissions";
import { defaultStorage, newStorageKey, type FileStorage } from "../storage";
import { inspector } from "../storage/file-type";
import { recordChanges } from "./activity";
import type { Db, WorkActor } from "./actor";
import { findVisibleTask, holdVisibleTask, orNull } from "./tasks";
import { LIMITED, overUploadLimit } from "./upload-limit";

/** What a version is: a file or a link. */
export type VersionSource =
  | { kind: "file"; name: string; type: string; size: number }
  | { kind: "link"; url: string; host: string };

/** What came of a version being sent to the client, in staff wording. */
export type DecisionView =
  | { status: "pending"; sentBy: string; sentAt: string }
  | {
      status: "approved" | "changes";
      by: string;
      /** The client company, when a client user decided. */
      company: string | null;
      at: string;
      note: string | null;
    }
  /** `byVersion` is null when the request was withdrawn. */
  | { status: "superseded"; byVersion: number | null };

export type VersionView = {
  id: string;
  version: number;
  /** The newest version. */
  current: boolean;
  addedBy: string;
  addedAt: string;
  /** When it was shared with the client; null while internal only. */
  sharedAt: string | null;
  /** The same, as a date. */
  sharedOn: string | null;
  /** "removable", or why not. Only said to people who may remove it. */
  removal: "removable" | RemovalBlock;
  decision: DecisionView | null;
  /**
   * The WhatsApp message it came with (E10 S89), for the mark. `view` says the
   * viewer may open the message (an Admin, the client's Manager or the task
   * owner) and its text is still kept.
   */
  via: { channel: "WHATSAPP"; messageId: string; view: boolean } | null;
} & VersionSource;

export interface DeliverableView {
  /** Newest first. */
  versions: VersionView[];
  /** The number a version added now gets. */
  nextVersion: number;
  /** The newest version, if it awaits the client's decision. */
  awaiting: number | null;
  /** Whether this viewer may add and remove versions. */
  edit: boolean;
  /** The task's client company, named on what was shared with it. */
  client: string | null;
}

const sourceOf = (row: DeliverableRow): VersionSource =>
  row.kind === "LINK"
    ? { kind: "link", url: row.url!, host: new URL(row.url!).host }
    : {
        kind: "file",
        name: row.fileName!,
        type: FILE_TYPES[extensionOf(row.fileName!)!]?.label ?? "File",
        size: row.size!,
      };

const personName = (person: { name: string | null; email: string }) =>
  person.name?.trim() || person.email;

function decisionOf(
  approval: ApprovalRecord | null,
  client: string | null,
): DecisionView | null {
  if (!approval) return null;
  switch (approval.status) {
    case "PENDING":
      return {
        status: "pending",
        sentBy: personName(approval.requestedBy),
        sentAt: moment(approval.requestedAt),
      };
    case "SUPERSEDED":
      return { status: "superseded", byVersion: approval.supersededByVersion };
    default:
      return {
        status: approval.status === "APPROVED" ? "approved" : "changes",
        by: approval.decidedBy ? personName(approval.decidedBy) : "Someone",
        company: approval.decidedBy?.role === "CLIENT" ? client : null,
        at: approval.decidedAt ? moment(approval.decidedAt) : "",
        note: approval.note,
      };
  }
}

/** Null if the actor may not see the task. */
export async function getDeliverable(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<DeliverableView | null> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found) return null;
  const { task, facts } = found;
  const [rows, approvals] = await Promise.all([
    data.deliverables.versions(task.id),
    data.approvals.onTask(task.id),
  ]);
  const client = task.client?.name ?? null;
  const latest = rows[0]?.version ?? 0;
  // Who may read the original message: as for a reply (`getReply`).
  const readsMessages =
    actor.role === "ADMIN" ||
    facts.isTaskOwner === true ||
    (actor.role === "MANAGER" && facts.inAssignedClient === true);
  const versions = rows.map((row: DeliverableRecord): VersionView => {
    const shared = row.sharedAt !== null;
    return {
      id: row.id,
      version: row.version,
      current: row.version === latest,
      addedBy: personName(row.addedBy),
      addedAt: moment(row.createdAt),
      sharedAt: row.sharedAt && moment(row.sharedAt),
      sharedOn: row.sharedAt && localFullDay(row.sharedAt),
      removal:
        removalBlock({ version: row.version, shared }, latest) ?? "removable",
      decision: decisionOf(
        latestRequest(approvals.filter((a) => a.deliverableId === row.id)),
        client,
      ),
      via:
        row.sourceMessageId && row.sourceMessage?.channel === "WHATSAPP"
          ? {
              channel: "WHATSAPP",
              messageId: row.sourceMessageId,
              view: readsMessages && row.sourceMessage.kept,
            }
          : null,
      ...sourceOf(row),
    };
  });
  return {
    versions,
    nextVersion: nextVersionNumber(rows.map((row) => row.version)),
    awaiting: versions[0]?.decision?.status === "pending" ? latest : null,
    edit: can(actor, "task.editDeliverable", facts),
    client,
  };
}

/** The newest version, as a person who is told someone else added one is. */
export interface LatestVersion {
  id: string;
  version: number;
  by: string;
}

export type DeliverableOutcome =
  /** No such task for this actor (any more), or they may not change it. */
  | { status: "denied" }
  /**
   * It is no longer what they were looking at. Nothing was changed. `latest` is
   * what is there now, if anything.
   */
  | { status: "conflict"; latest: LatestVersion | null }
  | { status: "invalid"; error: string }
  | { status: "ok" };

export type RemoveOutcome =
  | { status: "denied" }
  | { status: "conflict"; latest: LatestVersion | null }
  /** It has been shared with the client, so it stays. */
  | { status: "shared" }
  | { status: "ok" };

/** The id of the newest version the person saw, or "" for none. */
const seen = (replaces: unknown, row: DeliverableRow | null) =>
  replaces === (row?.id ?? "");

const labelOf = (row: DeliverableRow | null) =>
  row ? (row.kind === "LINK" ? row.url : row.fileName) : null;

/** What is newest now, for someone told it has changed. */
async function conflict(
  actor: WorkActor,
  key: unknown,
  db: Db,
): Promise<{ status: "conflict"; latest: LatestVersion | null }> {
  const found = await findVisibleTask(actor, key, forWorkspace(actor, db));
  const row =
    found && (await forWorkspace(actor, db).deliverables.onTask(found.task.id));
  return {
    status: "conflict",
    latest: row && {
      id: row.id,
      version: row.version,
      by: personName(row.addedBy),
    },
  };
}

/** Why this change cannot start; null if it can. Checked again when saved. */
async function refusal(
  actor: WorkActor,
  key: unknown,
  replaces: unknown,
  db: Db,
): Promise<DeliverableOutcome | null> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found || !can(actor, "task.editDeliverable", found.facts)) {
    return { status: "denied" };
  }
  const current = await data.deliverables.find(found.task.id);
  return seen(replaces, current) ? null : conflict(actor, key, db);
}

/** The person used up the hour's uploads while this file was on its way. */
class Limited extends Error {}

/**
 * Adds `next` as the next version, with its activity entry, all or nothing.
 * `replaces` is the newest version the person saw ("" for none).
 */
async function append(
  actor: WorkActor,
  key: unknown,
  replaces: unknown,
  next: Omit<NewDeliverable, "taskId" | "addedById">,
  db: Db,
): Promise<DeliverableOutcome> {
  const number = taskNumber(key);
  if (number === null) return { status: "denied" };
  const outcome = await forWorkspace(actor, db).transaction(
    async (tx): Promise<DeliverableOutcome> => {
      const held = await holdVisibleTask(actor, number, tx);
      if (!held || !can(actor, "task.editDeliverable", held.facts)) {
        return { status: "denied" };
      }
      const taskId = held.task.id;
      const current = await tx.deliverables.find(taskId);
      if (!seen(replaces, current)) return { status: "conflict", latest: null };
      // Again, now that the workspace is held: uploads at the same moment all
      // passed the first look.
      if (next.kind === "FILE" && (await overUploadLimit(actor, tx))) {
        throw new Limited("Over the upload limit.");
      }
      await tx.deliverables.create({
        ...next,
        taskId,
        addedById: actor.membershipId,
      });
      await recordChanges(
        tx,
        { actorId: actor.membershipId, source: "APP" },
        { entityType: "task", entityId: taskId },
        [
          {
            field: "deliverable",
            oldValue: null,
            newValue: next.kind === "LINK" ? next.url : next.fileName,
          },
        ],
      );
      return { status: "ok" };
    },
  );
  return outcome.status === "conflict" && !outcome.latest
    ? conflict(actor, key, db)
    : outcome;
}

/** A file nothing refers to. Failing to delete it must not undo anything. */
async function discard(storage: FileStorage, storageKey: string) {
  await storage
    .delete(storageKey)
    .catch((error) => logFailure("file-delete-failed", error));
}

export async function saveLink(
  actor: WorkActor,
  key: unknown,
  input: unknown,
  replaces: unknown,
  db?: Db,
): Promise<DeliverableOutcome> {
  const refused = await refusal(actor, key, replaces, db);
  if (refused) return refused;
  const checked = checkLink(input);
  if (checked.status === "invalid") return checked;
  return append(actor, key, replaces, {
    kind: "LINK",
    url: checked.url,
    fileName: null,
    size: null,
    storageKey: null,
  }, db);
}

/**
 * Removes a version: only the newest one, and only while it was never shared
 * with the client. Its number is then used by the next one added.
 */
export async function removeDeliverable(
  actor: WorkActor,
  key: unknown,
  id: unknown,
  db?: Db,
  storage: () => FileStorage = defaultStorage,
): Promise<RemoveOutcome> {
  const number = taskNumber(key);
  if (number === null || typeof id !== "string") return { status: "denied" };
  let old: string | null = null;
  const outcome = await forWorkspace(actor, db).transaction(
    async (tx): Promise<RemoveOutcome> => {
      const held = await holdVisibleTask(actor, number, tx);
      if (!held || !can(actor, "task.editDeliverable", held.facts)) {
        return { status: "denied" };
      }
      const taskId = held.task.id;
      const row = await orNull(tx.deliverables.version(taskId, id));
      // Already gone: there is nothing left to remove.
      if (!row) return { status: "ok" };
      if (row.sharedAt) return { status: "shared" };
      const latest = await tx.deliverables.find(taskId);
      if (latest?.id !== row.id) return { status: "conflict", latest: null };
      await tx.deliverables.remove(row.id);
      await recordChanges(
        tx,
        { actorId: actor.membershipId, source: "APP" },
        { entityType: "task", entityId: taskId },
        [{ field: "deliverable", oldValue: labelOf(row), newValue: null }],
      );
      old = row.storageKey;
      return { status: "ok" };
    },
  );
  if (old) await discard(storage(), old);
  return outcome.status === "conflict" && !outcome.latest
    ? conflict(actor, key, db)
    : outcome;
}

export interface Upload {
  /** As the uploader named it. */
  name: string;
  /** The length the request announced. */
  size: number;
  content: AsyncIterable<Uint8Array>;
}

/** Why the content was turned away while it was being written. */
class Rejected extends Error {
  constructor(readonly reason: string) {
    super("Upload rejected.");
  }
}

const CUT_SHORT = "The upload did not finish. Please try again.";

/** Passes the content on while counting it and looking at what it is. */
async function* checked(
  { size, content }: Upload,
  extension: FileExtension,
): AsyncIterable<Uint8Array> {
  const type = inspector(extension);
  let received = 0;
  for await (const chunk of content) {
    received += chunk.byteLength;
    if (received > MAX_FILE_BYTES) throw new Rejected(tooLarge(received));
    if (!type.push(chunk)) throw new Rejected(TYPE_NOT_ALLOWED);
    yield chunk;
  }
  // A connection that closed early must not leave half a file attached.
  if (received !== size) throw new Rejected(CUT_SHORT);
  if (!type.end()) throw new Rejected(TYPE_NOT_ALLOWED);
}

/**
 * Stores a file and attaches it. Nothing is read or written for someone who may
 * not, and whatever fails, no file is left behind.
 */
export async function uploadFile(
  actor: WorkActor,
  key: unknown,
  upload: Upload,
  replaces: unknown,
  db?: Db,
  storage: () => FileStorage = defaultStorage,
): Promise<DeliverableOutcome | typeof LIMITED> {
  const refused = await refusal(actor, key, replaces, db);
  if (refused) return refused;
  if (upload.size > MAX_FILE_BYTES) {
    return { status: "invalid", error: tooLarge(upload.size) };
  }
  const fileName = cleanFileName(upload.name);
  const extension = fileName && extensionOf(fileName);
  if (!fileName || !extension || upload.size <= 0) {
    return { status: "invalid", error: TYPE_NOT_ALLOWED };
  }
  if (await overUploadLimit(actor, forWorkspace(actor, db))) return LIMITED;

  const store = storage();
  const storageKey = newStorageKey();
  try {
    await store.write(storageKey, checked(upload, extension));
  } catch (error) {
    if (error instanceof Rejected) {
      return { status: "invalid", error: error.reason };
    }
    throw error;
  }
  let outcome: DeliverableOutcome;
  try {
    outcome = await append(
      actor,
      key,
      replaces,
      { kind: "FILE", url: null, fileName, size: upload.size, storageKey },
      db,
    );
  } catch (error) {
    if (error instanceof Limited) {
      await discard(store, storageKey);
      return LIMITED;
    }
    // The commit may have happened although its answer was lost. Keep the file
    // unless it is certain that nothing refers to it.
    const used = await forWorkspace(actor, db)
      .deliverables.usesKey(storageKey)
      .catch(() => true);
    if (!used) await discard(store, storageKey);
    throw error;
  }
  if (outcome.status !== "ok") await discard(store, storageKey);
  return outcome;
}

/**
 * Stores a file that came with an email (E10 S82) under the same rules as an
 * upload: size, name and type from `fileProblem`'s sources, and the content
 * looked at as it is written. It is not attached to anything here; the caller
 * does that in its transaction, and discards the key if that fails.
 */
export async function storeEmailFile(
  upload: Upload,
  storage: () => FileStorage = defaultStorage,
): Promise<
  | { status: "stored"; fileName: string; size: number; storageKey: string }
  | { status: "skipped"; reason: "too_large" | "type" | "empty" }
> {
  if (upload.size > MAX_FILE_BYTES) return { status: "skipped", reason: "too_large" };
  const fileName = cleanFileName(upload.name);
  const extension = fileName && extensionOf(fileName);
  if (upload.size <= 0) return { status: "skipped", reason: "empty" };
  if (!fileName || !extension) return { status: "skipped", reason: "type" };
  const store = storage();
  const storageKey = newStorageKey();
  try {
    await store.write(storageKey, checked(upload, extension));
  } catch (error) {
    if (error instanceof Rejected) {
      return {
        status: "skipped",
        reason: error.reason === TYPE_NOT_ALLOWED ? "type" : "too_large",
      };
    }
    throw error;
  }
  return { status: "stored", fileName, size: upload.size, storageKey };
}

/** Removes a file stored by `storeEmailFile` that nothing refers to. */
export const discardFile = (storageKey: string, storage: () => FileStorage = defaultStorage) =>
  discard(storage(), storageKey);

/**
 * The file, if the actor may see the task it is attached to right now. Null
 * alike for no access, a link, another task's file and one no longer attached.
 */
export async function openDownload(
  actor: WorkActor,
  key: unknown,
  id: unknown,
  db?: Db,
  storage: () => FileStorage = defaultStorage,
) {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found) return null;
  const row = await orNull(data.deliverables.version(found.task.id, id as string));
  if (!row || !row.storageKey || !row.fileName) return null;
  const extension = extensionOf(row.fileName);
  return {
    fileName: row.fileName,
    contentType: extension
      ? FILE_TYPES[extension].mime
      : "application/octet-stream",
    ...(await storage().read(row.storageKey)),
  };
}
