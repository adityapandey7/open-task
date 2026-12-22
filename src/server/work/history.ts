// A task's history (S20), worded for people. Read only. No Next.js imports.
import {
  describeReminder,
  isReminderFailure,
  isReminderField,
} from "../../lib/approval-reminder";
import {
  ARCHIVED_OPTION,
  fieldOfHistory,
  valueShown,
} from "../../lib/custom-values";
import { fullDay, fullWeekdayDay, moment } from "../../lib/dates";
import { commentText, NOT_APPLIED_WORDS, QUOTE_CUT } from "../../lib/email-reply";
import { extensionOf, FILE_TYPES, MAX_FILE_BYTES, sizeLabel } from "../../lib/deliverable";
import {
  decodeFileNote,
  fileNoteWords,
  PHOTO_NOT_APPLIED_WORDS,
  WHATSAPP_NOT_APPLIED_WORDS,
} from "../../lib/whatsapp-reply";
import { MAX_ATTEMPTS } from "../../lib/jobs";
import { DECISION_FIELD, decisionWords, parseDecision } from "../../lib/report-confirm";
import {
  parseDay,
  PRIORITY_LABELS,
  VISIBILITY_LABELS,
  type TaskPriority,
} from "../../lib/task";
import { HISTORY_SHOWN } from "../../lib/task-activity";
import {
  forWorkspace,
  NotFoundError,
  type ActivityRecord,
  type ChangeSource,
  type CustomFieldRecord,
  type ReplyMessageRecord,
} from "../data";
import { can } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";
import { findVisibleTask } from "./tasks";

/**
 * A piece of a sentence; names and values are emphasised, and a value that was
 * replaced is struck through (`old: true`, E08 S69).
 */
export type Words = (string | { strong: string; old?: true })[];

/** A custom field as the history words it (E08 S69). */
export type HistoryFields = Map<string, CustomFieldRecord>;

/** "Twitter / X (archived option)": a dropdown value by its option's name. */
function customValueText(field: CustomFieldRecord, stored: string): string {
  if (field.type === "DROPDOWN") {
    const option = field.options.find((candidate) => candidate.id === stored);
    if (!option) return stored;
    return option.retiredAt ? `${option.name} (${ARCHIVED_OPTION})` : option.name;
  }
  return valueShown(
    { id: field.id, name: field.name, type: field.type, options: [] },
    stored,
  );
}

/** What a `custom:<fieldId>` entry says; the field's current name, even if archived. */
function customWords(
  { field, oldValue, newValue }: Pick<ActivityRecord, "field" | "oldValue" | "newValue">,
  fields: HistoryFields,
): Words {
  const record = fields.get(fieldOfHistory(field) ?? "");
  if (!record) return ["changed a custom field"];
  const label = `${record.name}${record.archivedAt ? " (archived field)" : ""}`;
  if (oldValue === null && newValue !== null) {
    return [
      "set ",
      { strong: label },
      " to ",
      { strong: customValueText(record, newValue) },
      " (from empty)",
    ];
  }
  if (newValue === null && oldValue !== null) {
    return [
      "cleared ",
      { strong: label },
      " (was ",
      { strong: customValueText(record, oldValue), old: true },
      ", now empty)",
    ];
  }
  return [
    "changed ",
    { strong: label },
    " from ",
    { strong: customValueText(record, oldValue ?? ""), old: true },
    " to ",
    { strong: customValueText(record, newValue ?? "") },
  ];
}

/** The icon an entry is drawn with (E10 mockups); any change without its own is a "doc". */
export type HistoryIcon =
  | "flag"
  | "date"
  | "comment"
  | "mail"
  | "warn"
  | "ok"
  | "no"
  | "photo"
  | "doc";

export interface HistoryEntry {
  id: string;
  icon: HistoryIcon;
  /** The colour of the icon's circle: made by a message or confirmed, or turned down. */
  tone?: "accent" | "warn";
  actor: string;
  actorDeactivated: boolean;
  /** What they did, following their name. */
  what: Words;
  /** A grey label after the sentence: "Internal", "Internal only". */
  chip?: string;
  /** A move made by a client's decision: told without a name in front. */
  standalone?: boolean;
  /** Written by the job runner (S46): shown with an "Automatic" label. */
  automatic?: boolean;
  /** An automatic delivery that failed: said in words, and in red. */
  failed?: boolean;
  /** For a description, which is too long for the sentence. */
  change: { before: string; after: string } | null;
  /** "10 Dec 2026, 14:42", or "just now". */
  at: string;
  source: string;
  /** Made from an email reply (E10 S85) or a WhatsApp message (S88; `channel` says which). */
  email?: {
    channel: "EMAIL" | "WHATSAPP";
    /** The message it was made from; "View reply" opens it. */
    messageId: string;
    /** What the link does for this viewer: open the reply, say it was removed, or nothing. */
    reply: "view" | "removed" | "none";
    /** The new text of an unclear reply, cut at 600 characters; `full` when it was cut. */
    quote: { text: string; full: string | null } | null;
    /** Said after the time, "status unchanged, waiting for confirmation". */
    note: string | null;
    /** A reply that changed nothing: drawn as a warning. */
    warn: boolean;
  };
}

export interface HistoryPage {
  /** Newest first. */
  entries: HistoryEntry[];
  more: boolean;
}

const SOURCES: Record<ChangeSource, string> = {
  APP: "App",
  IMPORT: "Import",
  EMAIL: "Email",
  WHATSAPP: "WhatsApp",
  // What the system itself does: a reminder (below) or a repeating task (E08 S66).
  AUTOMATIC: "repeating task",
};

/** An automatic entry about the approval reminder says so; any other is a rule's. */
const sourceOf = (entry: ActivityRecord): string =>
  entry.source === "AUTOMATIC" && isReminderField(entry.field)
    ? "automatic reminder"
    : SOURCES[entry.source];

const FIELD_NAMES: Record<string, string> = {
  title: "title",
  owner: "owner",
  status: "status",
  priority: "priority",
  visibility: "visibility",
  startDate: "start date",
  dueDate: "due date",
};

const NOT_SET = "Not set";

const ROLE_WORDS: Record<string, string> = {
  ADMIN: "Admin",
  MANAGER: "Manager",
  MEMBER: "Member",
  GUEST: "Guest",
  CLIENT: "Client",
};

type Name = (membershipId: string | null) => string;

/** A picture that came by WhatsApp is "a photo" (E10 S89). */
const isPhoto = ({ field, oldValue, newValue, source }: ActivityRecord) =>
  field === "deliverable" &&
  oldValue === null &&
  source === "WHATSAPP" &&
  FILE_TYPES[extensionOf(newValue ?? "") ?? "pdf"].mime.startsWith("image/");

function iconOf(entry: ActivityRecord): Pick<HistoryEntry, "icon" | "tone"> {
  const { field, oldValue, newValue, source } = entry;
  if (field === DECISION_FIELD) {
    const decision = parseDecision(oldValue, newValue)?.decision;
    return decision === "confirmed"
      ? { icon: "ok", tone: "accent" }
      : decision === "dismissed"
        ? { icon: "no", tone: "warn" }
        : { icon: "flag" };
  }
  if (field === "emailReply" || isReminderFailure(field, newValue)) {
    return { icon: "warn", tone: "warn" };
  }
  if (field === "created") return { icon: source === "EMAIL" ? "mail" : "doc" };
  const icon: HistoryIcon =
    field === "reportedDone"
      ? "flag"
      : field === "dueDate" || field === "startDate"
        ? "date"
        : field === "comment"
          ? "comment"
          : isPhoto(entry)
            ? "photo"
            : (field === "review" && newValue === "approved") ||
                (field === "approval" && newValue?.startsWith("approved:"))
              ? "ok"
              : "doc";
  return source === "EMAIL" || source === "WHATSAPP" ? { icon, tone: "accent" } : { icon };
}

/** What a finished task's reply asked for, short enough for the line under the entry. */
const ASKED_CUT = 60;
function askedFor(body: string): string | null {
  const words = commentText(body).replace(/\s+/g, " ").trim();
  if (words === "(no text)") return null;
  const letters = [...words];
  return `"${letters.length > ASKED_CUT ? `${letters.slice(0, ASKED_CUT).join("").trimEnd()}...` : words}" ignored`;
}

/** A stored value as a person reads it. */
function shown(field: string, value: string | null, name: Name): string {
  if (value === null) return NOT_SET;
  if (field === "owner") return name(value);
  if (field === "priority") {
    return PRIORITY_LABELS[value as TaskPriority] ?? value;
  }
  if (field === "visibility") {
    return VISIBILITY_LABELS[value as keyof typeof VISIBILITY_LABELS] ?? value;
  }
  if (field === "startDate" || field === "dueDate") {
    const day = parseDay(value);
    return day ? fullDay(day) : value;
  }
  return value;
}

export function describe(
  entry: ActivityRecord,
  name: Name,
  isAdmin: (membershipId: string) => boolean = () => false,
  custom: HistoryFields = new Map(),
): Words {
  const { field, oldValue, newValue, source, actorId } = entry;
  // Email replies (E10 S85).
  if (field === "reportedDone") return ["reported this done"];
  // A decision on a reported "Done" (E10 S86).
  if (field === DECISION_FIELD) {
    const stored = parseDecision(oldValue, newValue);
    if (!stored) return ["recorded a decision on a reported done"];
    const reporter = name(stored.reporterId);
    return stored.decision === "cleared"
      ? ["Report from ", { strong: reporter }, ` cleared: task completed by ${name(actorId)}`]
      : [decisionWords(stored.decision) + " ", { strong: reporter }];
  }
  if (field === "emailReply") {
    // A WhatsApp photo or file that was not stored (E10 S89).
    const file = decodeFileNote(newValue);
    if (file) return [fileNoteWords(file.problem)];
    if (newValue === "photo_no_rights" || newValue === "photo_closed") {
      return [PHOTO_NOT_APPLIED_WORDS[newValue]];
    }
    const words = source === "WHATSAPP" ? WHATSAPP_NOT_APPLIED_WORDS : NOT_APPLIED_WORDS;
    return [newValue === "closed" ? words.closed : words.no_rights];
  }
  if (
    field === "dueDate" &&
    (source === "EMAIL" || source === "WHATSAPP") &&
    oldValue !== null &&
    newValue !== null
  ) {
    // With the weekday, as the mockup has it: a reply asks for days, not a date.
    const weekday = (value: string) => {
      const day = parseDay(value);
      return day ? fullWeekdayDay(day) : value;
    };
    return [
      "moved the due date ",
      { strong: weekday(oldValue), old: true },
      " to ",
      { strong: weekday(newValue) },
    ];
  }
  if (fieldOfHistory(field) !== null) {
    return customWords({ field, oldValue, newValue }, custom);
  }
  if (isReminderField(field)) {
    const words = describeReminder(
      field,
      newValue,
      { name: (id) => name(id), isAdmin },
      MAX_ATTEMPTS,
    );
    return words ?? ["recorded an automatic reminder"];
  }
  if (field === "created") return ["created the task"];
  if (field === "description") return ["changed the description"];
  if (field === "deliverable") {
    if (oldValue === null) {
      // The photo's name, version and size are said under it.
      return isPhoto(entry)
        ? ["added a photo"]
        : ["added the deliverable ", { strong: newValue ?? "" }];
    }
    return newValue === null
      ? ["removed the deliverable ", { strong: oldValue }]
      : [
          "replaced the deliverable ",
          { strong: oldValue },
          " with ",
          { strong: newValue },
        ];
  }
  if (field === "review") {
    return [
      newValue === "sent"
        ? "sent this for review"
        : newValue === "approved"
          ? "approved the review"
          : "requested changes",
    ];
  }
  if (field === "approval") {
    // "sent:3" or "withdrawn:3": what was done, and to which version.
    const [what, version, note] = (newValue ?? "").split(":");
    const of = version && version !== "0" ? ` (version ${version})` : "";
    // A decision: "approved:3", "approved:3:note" or "changes:3".
    if (what === "approved" || what === "changes") {
      const on = version && version !== "0" ? `version ${version}` : "the version";
      return [
        what === "approved"
          ? `approved ${on}${note ? " with a note" : ""}`
          : `requested changes on ${on}`,
      ];
    }
    return [
      what === "withdrawn"
        ? `withdrew the approval request${of}`
        : `sent this task to the client for approval${of}`,
    ];
  }
  if (field === "comment") {
    return [
      newValue === "SHARED"
        ? "added a Shared comment"
        : "added an Internal comment",
    ];
  }
  if (field === "checklist") {
    if (oldValue === null) {
      return ["added checklist item ", { strong: newValue ?? "" }];
    }
    return newValue === null
      ? ["removed checklist item ", { strong: oldValue }]
      : [
          "changed checklist item ",
          { strong: oldValue },
          " to ",
          { strong: newValue },
        ];
  }
  // Subtasks (E08 S64): "T-142" on the subtask, "T-151 Title" on the parent.
  if (field === "subtaskOf") {
    return ["made this a subtask of ", { strong: newValue ?? "" }];
  }
  if (field === "subtask") {
    return ["added subtask ", { strong: newValue ?? "" }];
  }
  if (field === "subtasksOpen") {
    const count = Number(newValue);
    return [
      `completed it with ${count} ${count === 1 ? "subtask" : "subtasks"} still open`,
    ];
  }
  if (field === "checklistTick") {
    // "done:Send the draft" or "open:Send the draft".
    const text = (newValue ?? "").replace(/^(done|open):/, "");
    return [
      newValue?.startsWith("done:") ? "ticked " : "unticked ",
      { strong: text },
      " on the checklist",
    ];
  }
  if (field === "watcher" || field === "tag") {
    const value = newValue ?? oldValue;
    return [
      `${newValue === null ? "removed" : "added"} ${field} `,
      { strong: field === "watcher" ? name(value) : (value ?? "") },
    ];
  }
  return [
    `changed ${FIELD_NAMES[field] ?? `the ${field}`} from `,
    { strong: shown(field, oldValue, name) },
    " to ",
    { strong: shown(field, newValue, name) },
  ];
}

/** Said of what happened within the last minute. */
const when = (at: Date, now: number) =>
  now - at.getTime() < 60_000 ? "just now" : moment(at);

/**
 * A page of history, newest first. Null alike for a task the actor may not see
 * and for someone who may see the task but not its history.
 */
export async function getHistory(
  actor: WorkActor,
  key: unknown,
  beforeId?: unknown,
  db?: Db,
): Promise<HistoryPage | null> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found || !can(actor, "task.viewHistory", found.facts)) return null;
  const { id } = found.task;
  // A reply that changed nothing is for the owner and an Admin only (E10 S85).
  const seesNotes = actor.role === "ADMIN" || found.facts.isTaskOwner === true;
  // And so is the text of a reply: an Admin, the client's Manager or the owner.
  const readsReplies =
    seesNotes || (actor.role === "MANAGER" && found.facts.inAssignedClient === true);
  const createdAt = await data.activity.firstAt("task", id, "created");
  let rows: ActivityRecord[];
  try {
    rows = await data.activity.listFor("task", id, {
      take: HISTORY_SHOWN + 1,
      beforeId: typeof beforeId === "string" ? beforeId : undefined,
      // Always the same person and moment as the owner entry beside it.
      without: seesNotes ? ["assignedBy"] : ["assignedBy", "emailReply"],
      // Creation wrote one entry per field; it reads as one line.
      // A subtask's own line ("made this a subtask of T-142") is written then too.
      fold: createdAt
        ? { at: createdAt, keep: ["created", "subtaskOf"] }
        : undefined,
    });
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
  const people = new Map(
    (await data.members.people()).map((person) => [person.id, person]),
  );
  // Field names are the current ones, archived fields included (E08 S69).
  const custom: HistoryFields = new Map();
  if (rows.some((entry) => fieldOfHistory(entry.field) !== null)) {
    for (const record of await data.customFields.list()) custom.set(record.id, record);
  }
  const name: Name = (membershipId) => {
    const person = people.get(membershipId ?? "");
    return person ? (person.name ?? person.email) : "Someone";
  };
  const now = Date.now();
  const company = found.task.client?.name ?? null;
  // The replies behind the entries on this page, for the quote and the link.
  const replies = new Map(
    (
      await data.inboundMessages.repliesOf(
        id,
        [
          ...new Set(
            rows.slice(0, HISTORY_SHOWN).flatMap((entry) =>
              entry.sourceMessageId ? [entry.sourceMessageId] : [],
            ),
          ),
        ],
      )
    ).map((reply) => [reply.id, reply]),
  );
  // The version a WhatsApp photo became, while it is still on the task, and the
  // messages that brought one.
  const photos = rows.filter(isPhoto);
  const versions = photos.length > 0 ? await data.deliverables.versions(id) : [];
  const versionOf = (entry: ActivityRecord) =>
    versions.find(
      (one) =>
        one.sourceMessageId !== null &&
        one.sourceMessageId === entry.sourceMessageId &&
        one.fileName === entry.newValue,
    );
  const withPhoto = new Set(photos.map((entry) => entry.sourceMessageId));
  /** Said after the time of an entry a message made. */
  const noteOf = (
    entry: ActivityRecord,
    reply: ReplyMessageRecord | undefined,
  ): string | null => {
    const sender = `from ${name(entry.actorId)}`;
    if (entry.field === "emailReply") {
      const file = decodeFileNote(entry.newValue);
      if (file) {
        const size =
          file.problem === "too_large" && file.size > 0
            ? ` (${sizeLabel(file.size)}, limit ${sizeLabel(MAX_FILE_BYTES)})`
            : "";
        return `${sender} · ${file.name}${size} · not stored`;
      }
      if (entry.newValue === "no_rights" || entry.newValue === "photo_no_rights") {
        const role = ROLE_WORDS[people.get(entry.actorId)?.role ?? "MEMBER"];
        const place = found.task.project?.name ?? company;
        return `${sender} (${role}, no edit rights${
          place ? ` on ${place}` : ""
        }) · no change made, no reply sent`;
      }
      const asked = reply?.body ? askedFor(reply.body) : null;
      return [sender, asked, "no change made, no reply sent"].filter(Boolean).join(" · ");
    }
    if (isPhoto(entry)) {
      const version = versionOf(entry);
      return version
        ? `version ${version.version} · ${entry.newValue} (${sizeLabel(version.size ?? 0)})`
        : entry.newValue;
    }
    const photo = withPhoto.has(entry.sourceMessageId) ? "sent with the photo" : null;
    if (entry.field === "reportedDone") {
      return [photo, "status unchanged, waiting for confirmation"].filter(Boolean).join(" · ");
    }
    if (entry.field === "comment") return photo ?? "nothing else changed";
    if (entry.field === "dueDate") {
      if (photo) return photo;
      // The subject is part of the message, so it is for those who may read it.
      if (!readsReplies || !reply?.subject) return null;
      return reply.channel === "WHATSAPP"
        ? "reply to the reminder"
        : `reply to "${reply.subject.replace(/^(\s*re:\s*)+/i, "")}"`;
    }
    return null;
  };
  const emailOf = (entry: ActivityRecord): HistoryEntry["email"] => {
    if (!entry.sourceMessageId) return undefined;
    if (entry.source !== "EMAIL" && entry.source !== "WHATSAPP" && entry.field !== DECISION_FIELD) {
      return undefined;
    }
    const reply = replies.get(entry.sourceMessageId);
    // A decision points at the report it is about, and carries the note (S86).
    if (entry.field === DECISION_FIELD) {
      const stored = parseDecision(entry.oldValue, entry.newValue);
      return {
        channel: reply?.channel ?? "EMAIL",
        messageId: entry.sourceMessageId,
        reply: !readsReplies ? "none" : reply?.body ? "view" : "removed",
        quote: stored?.note ? { text: stored.note, full: null } : null,
        note: stored
          ? stored.decision === "cleared"
            ? "no confirmation was needed"
            : `reported ${moment(stored.reportedAt)} · ${stored.decision} ${moment(entry.createdAt)}${
                stored.decision === "dismissed" ? " · status unchanged" : ""
              }`
          : null,
        warn: false,
      };
    }
    const refused = entry.field === "emailReply";
    // A sender who may not edit never had a text kept, so there is nothing to open.
    const file = refused ? decodeFileNote(entry.newValue) : null;
    const kept =
      entry.newValue !== "no_rights" &&
      entry.newValue !== "photo_no_rights" &&
      file === null &&
      // A photo sent with no words to a finished task kept nothing to open.
      !(entry.newValue === "photo_closed" && !reply?.body);
    const words =
      entry.field === "comment" && reply?.body
        ? commentText(reply.body)
        : null;
    return {
      channel: entry.source === "WHATSAPP" ? "WHATSAPP" : "EMAIL",
      messageId: entry.sourceMessageId,
      reply: !readsReplies || !kept ? "none" : reply?.body ? "view" : "removed",
      quote:
        words && readsReplies
          ? {
              text: [...words].slice(0, QUOTE_CUT).join("").trimEnd(),
              full: [...words].length > QUOTE_CUT ? words : null,
            }
          : null,
      note: noteOf(entry, reply),
      warn: refused,
    };
  };
  // A decision and the move it caused are written together, so they share
  // a moment and a person.
  const decided = new Map<string, string>();
  for (const entry of rows) {
    const kind = /^(approved|changes):/.exec(entry.newValue ?? "")?.[1];
    if (entry.field === "approval" && kind) {
      decided.set(
        `${entry.actorId}@${entry.createdAt.getTime()}`,
        kind === "approved" ? " after client approval" : " after the client asked for changes",
      );
    }
  }
  return {
    entries: rows.slice(0, HISTORY_SHOWN).map((entry) => {
      const after =
        entry.field === "status"
          ? decided.get(`${entry.actorId}@${entry.createdAt.getTime()}`)
          : undefined;
      const person = people.get(entry.actorId);
      const automatic = entry.source === "AUTOMATIC";
      // Nobody created it: the email did (E10 S82).
      const fromEmail = entry.source === "EMAIL" && entry.field === "created";
      return {
        id: entry.id,
        ...iconOf(entry),
        chip:
          entry.field === "comment" && entry.newValue !== "SHARED"
            ? "Internal"
            : // Said only while it is true: the version may be shared since.
              isPhoto(entry) && versionOf(entry)?.sharedAt === null
              ? "Internal only"
              : undefined,
        actor:
          person?.role === "CLIENT" && company
            ? `${name(entry.actorId)} (${company})`
            : name(entry.actorId),
        actorDeactivated: person?.deactivatedAt != null,
        what: after
          ? [
              "The status changed from ",
              { strong: shown("status", entry.oldValue, name) },
              " to ",
              { strong: shown("status", entry.newValue, name) },
              after,
            ]
          : fromEmail
            ? ["Created from email"]
          : automatic && entry.field === "created"
            ? ["Created by a repeat rule"]
            : describe(
                entry,
                name,
                (id) => people.get(id)?.role === "ADMIN",
                custom,
              ),
        // An automatic entry has no person to put in front of it, nor a note
        // about a reply that changed nothing.
        standalone:
          after ||
          automatic ||
          fromEmail ||
          entry.field === "emailReply" ||
          (entry.field === DECISION_FIELD && entry.newValue === "cleared")
            ? true
            : undefined,
        email: emailOf(entry),
        automatic: automatic ? true : undefined,
        failed: isReminderFailure(entry.field, entry.newValue) ? true : undefined,
        change:
          entry.field === "description"
            ? {
                before: entry.oldValue ?? NOT_SET,
                after: entry.newValue ?? NOT_SET,
              }
            : null,
        at: when(entry.createdAt, now),
        source: sourceOf(entry),
      };
    }),
    more: rows.length > HISTORY_SHOWN,
  };
}
