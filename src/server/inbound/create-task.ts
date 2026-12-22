// Turns a read, allowed email into an Internal task (E10 S82). No Next.js
// imports. It only ever creates: it never looks for, reads or changes an
// existing task (matching to one is S83).
//
// The files are written to storage first (the same size, name and type rules
// as an upload), then one transaction creates the task, its files and its
// history and makes the recorded message the task's source; if that fails, the
// files are removed again and the message stays unhandled.
import {
  attachmentSkip,
  chooseOwner,
  descriptionFromText,
  encodeSkipped,
  resolveClient,
  senderText,
  titleFromSubject,
  type SkipReason,
} from "../../lib/email-task";
import type { InboundMessage } from "../../lib/inbound";
import { taskKey } from "../../lib/task";
import {
  type CaptureAddressRecord,
  type NewTask,
  type WorkspaceData,
} from "../data";
import { logFailure } from "../log";
import type { FileStorage } from "../storage";
import { changesBetween, recordChanges } from "../work/activity";
import { discardFile, storeEmailFile } from "../work/deliverables";
import { defaultStatus, workspaceStatuses } from "../work/statuses";
import { logged, orNull } from "../work/tasks";

export type CreateOutcome =
  | { status: "created"; key: string; taskId: string }
  | { status: "none"; reason: "no_owner" | "create_failed" };

/** Thrown inside the transaction so that everything in it is undone. */
class Undo extends Error {}

const once = async function* (bytes: Uint8Array) {
  yield bytes;
};

/** Text Postgres can hold: no NUL, no lone surrogates. */
export const storable = (text: string) => text.toWellFormed().replace(/\u0000/g, "");

export interface Kept {
  fileName: string;
  size: number;
  storageKey: string;
}

/**
 * Writes the files of a message to storage under the upload rules (size, name
 * and type, and the content looked at as it is written). Returns the files kept
 * and, one entry each, those that were not; null if storage failed (nothing is
 * left behind then). Used for a new task (S82) and for a reply on a task (S85).
 */
export async function keepAttachments(
  message: Pick<InboundMessage, "attachments">,
  storage?: () => FileStorage,
): Promise<{ kept: Kept[]; skipped: string[] } | null> {
  const kept: Kept[] = [];
  const skipped: string[] = [];
  const skip = (reason: SkipReason, name: string) =>
    skipped.push(encodeSkipped(reason, name));
  try {
    for (const file of message.attachments) {
      const before = attachmentSkip({
        name: file.name,
        // What arrived, when something did; else what the provider announced.
        size: file.content ? file.content.byteLength : file.size,
        hasContent: file.content !== undefined,
      });
      if (before || !file.content) {
        skip(before ?? "no_content", file.name);
        continue;
      }
      const result = await storeEmailFile(
        { name: file.name, size: file.content.byteLength, content: once(file.content) },
        storage,
      );
      if (result.status === "skipped") skip(result.reason, file.name);
      else kept.push(result);
    }
  } catch (error) {
    await discardAll(kept, storage);
    logFailure("inbound-attachment-failed", error);
    return null;
  }
  return { kept, skipped };
}

export async function createTaskFromEmail(input: {
  data: WorkspaceData;
  message: InboundMessage;
  address: Pick<CaptureAddressRecord, "projectId">;
  /** What the allowed sender stands for, if it names a client. */
  senderClientId: string | null;
  /** The recorded message row that becomes the task's source. */
  messageId: string;
  storage?: () => FileStorage;
}): Promise<CreateOutcome> {
  const { data, message, address, senderClientId, messageId, storage } = input;
  const project = address.projectId
    ? await orNull(data.projects.get(address.projectId))
    : null;

  // The files first, outside the transaction (a write to storage can be slow).
  const stored = await keepAttachments(message, storage);
  if (stored === null) {
    await data.inboundMessages.setReason(messageId, "create_failed").catch(() => {});
    return { status: "none", reason: "create_failed" };
  }
  const { kept, skipped } = stored;

  try {
    const made = await data.transaction(async (tx) => {
      // First, as every task write does: two creations never wait for each other's locks.
      await tx.tasks.holdNumbering();
      const clientId = resolveClient({
        projectClientId: project?.client.id ?? null,
        senderClientId,
      });
      const client = clientId ? await orNull(tx.clients.get(clientId)) : null;
      const ownerId = chooseOwner({
        managerIds: client?.managers.map((manager) => manager.membershipId) ?? [],
        people: await tx.members.people(),
      });
      if (!ownerId) return null;
      // Locked, so that the person cannot be deactivated while the task is made.
      const owner = await tx.members.hold(ownerId);
      if (!owner || owner.deactivatedAt !== null) return null;

      const statuses = await workspaceStatuses(tx);
      const status = defaultStatus(statuses);
      const task: NewTask = {
        number: await tx.tasks.nextNumber(),
        title: titleFromSubject(message.subject),
        description: descriptionFromText(message.text),
        clientId: client?.id ?? null,
        projectId: client && project && project.client.id === client.id ? project.id : null,
        ownerId,
        // Nobody assigned it: the owner is both, and the page says "Email capture".
        assignedById: ownerId,
        statusId: status.id,
        priority: "MEDIUM",
        visibility: "INTERNAL",
        startDate: null,
        dueDate: null,
      };
      const { id } = await tx.tasks.create(task);
      for (const file of kept) {
        await tx.deliverables.create({
          taskId: id,
          kind: "FILE",
          url: null,
          fileName: file.fileName,
          size: file.size,
          storageKey: file.storageKey,
          addedById: ownerId,
        });
      }
      await recordChanges(
        tx,
        { actorId: ownerId, source: "EMAIL" },
        { entityType: "task", entityId: id },
        [
          ...changesBetween(
            {},
            logged(task, {
              client: client?.name ?? null,
              project: task.projectId ? (project?.name ?? null) : null,
              status: status.name,
            }),
          ),
          ...kept.map((file) => ({
            field: "deliverable",
            oldValue: null,
            newValue: file.fileName,
          })),
        ],
      );
      const marked = await tx.inboundMessages.markCreated(messageId, {
        taskId: id,
        subject: storable(message.subject),
        body: storable(message.text),
        sender: storable(senderText(message.fromName ?? null, message.from)),
        attachmentCount: message.attachments.length,
        skippedFiles: skipped.map(storable),
      });
      if (!marked) throw new Undo();
      return { key: taskKey(task.number), taskId: id };
    });
    if (!made) {
      await discardAll(kept, storage);
      await data.inboundMessages.setReason(messageId, "no_owner").catch(() => {});
      return { status: "none", reason: "no_owner" };
    }
    return { status: "created", ...made };
  } catch (error) {
    // The commit may have happened although its answer was lost: keep a file
    // that something refers to.
    for (const file of kept) {
      const used = await data.deliverables.usesKey(file.storageKey).catch(() => true);
      if (!used) await discardFile(file.storageKey, storage).catch(() => {});
    }
    if (!(error instanceof Undo)) logFailure("inbound-create-task-failed", error);
    await data.inboundMessages.setReason(messageId, "create_failed").catch(() => {});
    return { status: "none", reason: "create_failed" };
  }
}

export async function discardAll(kept: Kept[], storage?: () => FileStorage) {
  for (const file of kept) await discardFile(file.storageKey, storage).catch(() => {});
}
