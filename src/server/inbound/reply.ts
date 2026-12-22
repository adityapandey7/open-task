// Applies an emailed reply to the task it was matched to (E10 S85). No Next.js
// imports. The reply is read by `parseReply` and done through the same task
// services the app uses (`applyFields`, `insertComment`, the deliverable store),
// with the change's source set to EMAIL and the message as its source link.
//
// What an email can do is small and fixed: move the due date later, raise
// "Reported done" (a person confirms it, S86) or become an Internal comment. It
// can never close, delete or reassign a task: there is no code path for it, and
// the parser has no such intent. A sender who may not edit the task, and any
// reply to a finished task, change nothing; the owner and Admin get a note in
// History and an Admin a row on the S80 list. Nobody is ever emailed back.
//
// Everything that changes is written in ONE transaction together with the
// record of the message (`markReply`), which only an unhandled message can pass:
// a second delivery applies nothing.
import {
  commentText,
  decideReply,
  reasonOf,
  type ReplyAction,
} from "../../lib/email-reply";
import { decodeSkipped, encodeSkipped, senderText, shownFileName } from "../../lib/email-task";
import type { InboundMessage } from "../../lib/inbound";
import { parseReply } from "../../lib/reply-parser";
import { taskKey } from "../../lib/task";
import {
  encodeFileNote,
  photoReasonOf,
  WHATSAPP_REASONS,
  type FileProblem,
} from "../../lib/whatsapp-reply";
import { type WorkspaceData } from "../data";
import { logFailure } from "../log";
import { can } from "../policy/permissions";
import { editableFields } from "../policy/task-fields";
import type { FileStorage } from "../storage";
import { recordChanges } from "../work/activity";
import type { WorkActor } from "../work/actor";
import { insertComment } from "../work/comments";
import { discardFile } from "../work/deliverables";
import { announceReport } from "../work/report-flag";
import { workspaceStatuses } from "../work/statuses";
import { applyFields, findVisibleTask, holdVisibleTask } from "../work/tasks";
import { discardAll, keepAttachments, storable, type Kept } from "./create-task";

/** A file of a WhatsApp message that was not stored, and why (E10 S89). */
export interface RejectedFile {
  problem: FileProblem;
  size: number;
  name: string;
}

export type ReplyOutcome =
  | {
      status: "applied";
      outcome: "UPDATED" | "REPORTED" | "UNMATCHED";
      reason: string;
      key: string;
      /** How many files were attached to the task, and those that were not (WhatsApp only). */
      stored: number;
      rejected: RejectedFile[];
    }
  /** The task or the message row is gone, or something refused to write: nothing changed. */
  | { status: "failed" };

/** Thrown inside the transaction so that everything in it is undone. */
class Undo extends Error {}

/** What the kept message says for a photo sent with no words. */
const NO_CAPTION = "(photo, no caption)";

export interface ReplyInput {
  data: WorkspaceData;
  message: InboundMessage;
  /** The recorded message row this reply is. */
  messageId: string;
  /** The short number of the task (T-n) the reply is about. */
  taskNumber: number;
  /** The person the sender stands for. */
  sender: WorkActor;
  storage?: () => FileStorage;
  /**
   * What is read (and, for an unclear reply, written as the comment) when it is
   * not the whole text: a WhatsApp message with its task ID taken out (S88).
   */
  readText?: string;
  /** How the sender is named in the kept message. WhatsApp: the person's name, never the number. */
  senderLabel?: string;
}

export async function applyReply(input: ReplyInput): Promise<ReplyOutcome> {
  const { data, message, messageId, taskNumber, sender, storage } = input;
  const readText = input.readText ?? message.text;
  const intent = parseReply(readText);
  const subject = storable(message.subject);
  const body = storable(message.text);
  const from = storable(
    input.senderLabel ?? senderText(message.fromName ?? null, message.from),
  );
  const whatsapp = message.channel === "WHATSAPP";
  // A WhatsApp photo or file; with no words it is added and nothing else is done (E10 S89).
  const media = whatsapp && message.attachments.length > 0;
  const captionless = media && readText.trim() === "";

  // Files are written first, outside the transaction, and only for a reply that
  // is likely to be applied. The transaction decides again and discards them if not.
  let kept: Kept[] = [];
  let skipped: string[] = [];
  if (message.attachments.length > 0) {
    const pre = await preview(data, sender, taskNumber);
    if (pre !== null && pre.mayFiles && decideReply(intent, pre.facts).kind !== "refused") {
      const stored = await keepAttachments(message, storage);
      if (stored === null) return { status: "failed" };
      kept = stored.kept;
      skipped = stored.skipped;
    }
  }

  try {
    const done = await data.transaction(async (tx) => {
      // As every task write does: the workspace, the sender and the task, locked in order.
      const held =
        sender.role === "CLIENT" ? null : await holdVisibleTask(sender, taskNumber, tx);
      const task = held?.task ?? (await tx.tasks.find(taskNumber));
      if (!task) throw new Undo();

      const statuses = await workspaceStatuses(tx);
      const closed = statuses.find((status) => status.id === task.statusId)?.category === "DONE";
      const mayEdit = !!held && editableFields(sender, held.facts).includes("dueDate");
      let action: ReplyAction = decideReply(intent, {
        mayEdit,
        closed,
        dueDate: task.dueDate,
        alreadyReported: false,
      });
      if (captionless && action.kind === "comment") action = { kind: "filesOnly" };

      const origin = {
        source: whatsapp ? ("WHATSAPP" as const) : ("EMAIL" as const),
        sourceMessageId: messageId,
      };
      const entity = { entityType: "task" as const, entityId: task.id };
      const actorOrigin = { actorId: sender.membershipId, ...origin };
      let outcome: "UPDATED" | "REPORTED" | "UNMATCHED" = "UPDATED";
      let text: string | null = captionless ? NO_CAPTION : body;
      let attributedTo: string | null = from;

      switch (action.kind) {
        case "refused": {
          // Changes nothing. The text is kept only when the sender was allowed to
          // write (a finished task), never for someone who may not.
          outcome = "UNMATCHED";
          // A photo with no words has no text worth keeping (E10 S89).
          if (action.reason === "no_rights" || captionless) {
            text = null;
            attributedTo = null;
          }
          await recordChanges(tx, actorOrigin, entity, [
            {
              field: "emailReply",
              oldValue: null,
              newValue: media ? `photo_${action.reason}` : action.reason,
            },
          ]);
          break;
        }
        case "filesOnly":
          break;
        case "extend": {
          const result = await applyFields(sender, task, { dueDate: action.to }, tx, origin);
          if (result.status !== "ok") throw new Undo();
          break;
        }
        case "report": {
          const reportedAt = new Date();
          if (
            await tx.tasks.reportDone(
              task.id,
              sender.membershipId,
              reportedAt,
              whatsapp ? "WHATSAPP" : "EMAIL",
            )
          ) {
            outcome = "REPORTED";
            await recordChanges(tx, actorOrigin, entity, [
              { field: "reportedDone", oldValue: null, newValue: "reported" },
            ]);
            // The Admins and the client's Manager are told in the app (S86).
            await announceReport(
              tx,
              task,
              sender.membershipId,
              reportedAt,
              whatsapp ? "WHATSAPP" : "EMAIL",
            );
          } else {
            // Raised by someone already: the reply is kept, nothing is logged twice.
            action = { kind: "reportAgain" };
            outcome = "REPORTED";
          }
          break;
        }
        case "reportAgain":
          outcome = "REPORTED";
          break;
        case "comment": {
          await insertComment(
            tx,
            sender,
            task.id,
            { body: commentText(readText), visibility: "INTERNAL", mentionIds: [] },
            origin,
          );
          break;
        }
      }

      // Files only for a reply that was applied, and only if the sender may add them.
      let filesAdded: Kept[] = [];
      let filesSkipped = skipped;
      if (action.kind !== "refused" && kept.length > 0) {
        if (held && can(sender, "task.editDeliverable", held.facts)) {
          for (const file of kept) {
            await tx.deliverables.create({
              taskId: task.id,
              kind: "FILE",
              url: null,
              fileName: file.fileName,
              size: file.size,
              storageKey: file.storageKey,
              addedById: sender.membershipId,
              // A WhatsApp photo shows its mark and "View message" (E10 S89).
              sourceMessageId: whatsapp ? messageId : null,
            });
          }
          await recordChanges(
            tx,
            actorOrigin,
            entity,
            kept.map((file) => ({
              field: "deliverable",
              oldValue: null,
              newValue: file.fileName,
            })),
          );
          filesAdded = kept;
        } else {
          filesSkipped = [...skipped, ...kept.map((file) => `no_rights|${file.fileName}`)];
        }
      }

      // A WhatsApp file that was not stored: a note in History for the owner and
      // Admin, and the reason the S80 list shows (E10 S89).
      const rejected: RejectedFile[] = [];
      if (media && action.kind !== "refused") {
        const unread =
          kept.length === 0 && skipped.length === 0
            ? message.attachments.map((file) => encodeSkipped("no_rights", file.name))
            : [];
        for (const entry of [...filesSkipped, ...unread]) {
          const { reason: why, name } = decodeSkipped(entry);
          rejected.push({
            problem:
              why === "too_large"
                ? "too_large"
                : why === "type"
                  ? "type"
                  : why === "no_rights"
                    ? "no_rights"
                    : "unreadable",
            size: message.attachments.find((file) => shownFileName(file.name) === name)?.size ?? 0,
            name,
          });
        }
        if (rejected.length > 0) {
          await recordChanges(
            tx,
            actorOrigin,
            entity,
            rejected.map((file) => ({
              field: "emailReply",
              oldValue: null,
              newValue: encodeFileNote(file.problem, file.size, file.name),
            })),
          );
        }
      }
      let reason = reasonOf(action);
      if (media) {
        if (action.kind === "refused") {
          reason =
            action.reason === "closed"
              ? WHATSAPP_REASONS.photoClosed
              : WHATSAPP_REASONS.photoNoRights;
        } else if (captionless && filesAdded.length === 0 && rejected.length > 0) {
          // Nothing was said and nothing stored: the S80 list shows why.
          outcome = "UNMATCHED";
          reason = photoReasonOf(rejected[0].problem);
        }
      }

      const marked = await tx.inboundMessages.markReply(messageId, {
        taskId: task.id,
        outcome,
        reason,
        subject: text === null ? null : subject,
        body: text,
        sender: attributedTo,
        attachmentCount: message.attachments.length,
        skippedFiles: filesSkipped.map(storable),
      });
      if (!marked) throw new Undo();
      return {
        outcome,
        reason,
        key: taskKey(task.number),
        used: filesAdded,
        rejected,
      };
    });
    // A file the transaction did not attach is removed again.
    await discardAll(
      kept.filter((file) => !done.used.includes(file)),
      storage,
    );
    return {
      status: "applied",
      outcome: done.outcome,
      reason: done.reason,
      key: done.key,
      stored: done.used.length,
      rejected: done.rejected,
    };
  } catch (error) {
    // The commit may have happened although its answer was lost: keep a file
    // that something refers to.
    for (const file of kept) {
      const used = await data.deliverables.usesKey(file.storageKey).catch(() => true);
      if (!used) await discardFile(file.storageKey, storage).catch(() => {});
    }
    if (!(error instanceof Undo)) logFailure("inbound-reply-failed", error);
    return { status: "failed" };
  }
}

/** What the sender may do now, read before the transaction (it is read again in it). */
async function preview(data: WorkspaceData, sender: WorkActor, taskNumber: number) {
  if (sender.role === "CLIENT") return null;
  const found = await findVisibleTask(sender, taskKey(taskNumber), data);
  if (!found) return null;
  const statuses = await workspaceStatuses(data);
  const closed =
    statuses.find((status) => status.id === found.task.status.id)?.category === "DONE";
  return {
    mayFiles: can(sender, "task.editDeliverable", found.facts),
    facts: {
      mayEdit: editableFields(sender, found.facts).includes("dueDate"),
      closed,
      dueDate: found.task.dueDate,
      alreadyReported: found.task.reportedDone !== null,
    },
  };
}
