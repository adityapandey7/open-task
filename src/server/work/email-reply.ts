// What a task shows about the email replies made to it (E10 S85): the original
// reply behind a History entry, and the note for the owner and Admin when a reply
// changed nothing. Every function checks the actor itself; a client user gets
// nothing, as for any staff task. No Next.js imports.
import { moment } from "../../lib/dates";
import { readAs } from "../../lib/email-reply";
import { taskKey } from "../../lib/task";
import { WHATSAPP_REASONS } from "../../lib/whatsapp-reply";
import { forWorkspace } from "../data";
import type { Db, WorkActor } from "./actor";
import { findVisibleTask } from "./tasks";

const MS_DAY = 24 * 60 * 60 * 1000;
/** A "did not change this task" note stays on the task page this long. */
export const NOTE_DAYS = 7;

const named = (person: { name: string | null; email: string }) =>
  person.name ?? person.email;

export interface ReplyView {
  /** Where it came from; a WhatsApp message has no subject and its number is never shown. */
  channel: "EMAIL" | "WHATSAPP";
  from: string;
  /** "21 Dec 2026, 18:12 UTC" */
  received: string;
  subject: string;
  text: string;
  /** "Due date +2 days", "Reported done", "Internal comment"; null for a reply that changed nothing. */
  readAs: string | null;
}

export type ReplyRead =
  /** No such task, no such reply on it, or the viewer may not read replies. */
  | { status: "denied" }
  /** Its text was removed (30 days). */
  | { status: "removed" }
  | { status: "ok"; reply: ReplyView };

export async function getReply(
  actor: WorkActor,
  key: unknown,
  messageId: unknown,
  db?: Db,
): Promise<ReplyRead> {
  if (typeof messageId !== "string" || messageId === "" || messageId.includes("\0")) {
    return { status: "denied" };
  }
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found) return { status: "denied" };
  const { task, facts } = found;
  // Admin, the client's Manager or the task owner may read a reply.
  const mayRead =
    actor.role === "ADMIN" ||
    facts.isTaskOwner === true ||
    (actor.role === "MANAGER" && facts.inAssignedClient === true);
  if (!mayRead) return { status: "denied" };
  const [reply] = await data.inboundMessages.repliesOf(task.id, [messageId]);
  // A sender who may not edit never had a text kept: there is nothing to open.
  if (!reply || reply.reason === "reply_no_rights" || reply.reason === WHATSAPP_REASONS.photoNoRights) {
    return { status: "denied" };
  }
  if (reply.body === null) return { status: "removed" };
  return {
    status: "ok",
    reply: {
      channel: reply.channel,
      from: reply.sender ?? "",
      received: moment(reply.receivedAt),
      subject: reply.subject ?? "",
      text: reply.body,
      readAs: readAs(reply.reason),
    },
  };
}

export interface ReplyNote {
  reason: "no_rights" | "closed";
  /** How the message came (E10 S88); the note names it. */
  channel: "EMAIL" | "WHATSAPP";
  /** Who wrote the reply, "Jordan Lee". */
  by: string;
  /** The viewer wrote it. */
  you: boolean;
  /** The task key, "T-305". */
  key: string;
}

/**
 * The newest reply of the last week that changed nothing, for the owner and any
 * Admin (E10 S85). Null for anyone else, and when there is none.
 */
export async function getReplyNote(
  actor: WorkActor,
  key: unknown,
  now: Date = new Date(),
  db?: Db,
): Promise<ReplyNote | null> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found) return null;
  const { task, facts } = found;
  if (actor.role !== "ADMIN" && facts.isTaskOwner !== true) return null;
  const last = await data.activity.latestOf(
    "task",
    task.id,
    "emailReply",
    new Date(now.getTime() - NOTE_DAYS * MS_DAY),
  );
  if (!last || (last.newValue !== "no_rights" && last.newValue !== "closed")) return null;
  const people = await data.members.people();
  const person = people.find((one) => one.id === last.actorId);
  return {
    reason: last.newValue,
    channel: last.source === "WHATSAPP" ? "WHATSAPP" : "EMAIL",
    by: person ? named(person) : "Someone",
    you: last.actorId === actor.membershipId,
    key: taskKey(task.number),
  };
}
