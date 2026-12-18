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
import { fullDay, moment } from "../../lib/dates";
import { MAX_ATTEMPTS } from "../../lib/jobs";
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

export interface HistoryEntry {
  id: string;
  actor: string;
  actorDeactivated: boolean;
  /** What they did, following their name. */
  what: Words;
  /** A move made by a client's decision: told without a name in front. */
  standalone?: boolean;
  /** Written by the job runner (S46): shown with an "Automatic" label. */
  automatic?: boolean;
  /** An automatic delivery that failed: said in words, and in red. */
  failed?: boolean;
  /** For a description, which is too long for the sentence. */
  change: { before: string; after: string } | null;
  /** "10 Dec 2026, 09:12 UTC", or "just now". */
  at: string;
  source: string;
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

type Name = (membershipId: string | null) => string;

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
  { field, oldValue, newValue }: ActivityRecord,
  name: Name,
  isAdmin: (membershipId: string) => boolean = () => false,
  custom: HistoryFields = new Map(),
): Words {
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
      return ["added the deliverable ", { strong: newValue ?? "" }];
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
        ? "added a shared comment"
        : "added an internal comment",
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
  const createdAt = await data.activity.firstAt("task", id, "created");
  let rows: ActivityRecord[];
  try {
    rows = await data.activity.listFor("task", id, {
      take: HISTORY_SHOWN + 1,
      beforeId: typeof beforeId === "string" ? beforeId : undefined,
      // Always the same person and moment as the owner entry beside it.
      without: ["assignedBy"],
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
      return {
        id: entry.id,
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
          : automatic && entry.field === "created"
            ? ["Created by a repeat rule"]
            : describe(
                entry,
                name,
                (id) => people.get(id)?.role === "ADMIN",
                custom,
              ),
        // An automatic entry has no person to put in front of it.
        standalone: after || automatic ? true : undefined,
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
