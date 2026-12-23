// Personal data requests (E11 S93): the rules that need no database. What the
// jobs are called, what an erasure writes in place of a person, the reference
// of a request, how its summary is stored and read back, the words and the
// numbers the pages show, and the access copy's README and file name. Pure: the
// server side (src/server/work/data-requests.ts and src/server/auth/data-requests.ts)
// reads, writes and checks who may.
import { utcMoment } from "./dates";
import { localToday } from "./work-day";

export const DATA_ACCESS_JOB = "dataRequest.access";
export const DATA_EXPIRE_JOB = "dataRequest.expire";

/** A download link lasts this long after the access copy is ready. */
export const DATA_LINK_MS = 24 * 60 * 60_000;
/**
 * The job is queued just after the request is saved, so for this long a
 * PREPARING access copy with no job yet is still counted as being made. An
 * erasure runs inside the request that asked for it and has no job: after this
 * long a PREPARING erasure is shown as stopped.
 */
export const DATA_JOB_GRACE_MS = 2 * 60_000;
/** How often the page asks how far a request has got. */
export const DATA_POLL_MS = 3000;
/** Rows read from the database at a time for an access copy. */
export const DATA_PAGE_ROWS = 500;

/** A retry of the same request is a new job, so the key carries the time it was asked for. */
export const accessJobKey = (requestId: string, askedAt: Date) =>
  `${DATA_ACCESS_JOB}:${requestId}:${askedAt.getTime()}`;
/** Every job of one request: what "is it still going to be made" looks for. */
export const accessJobPrefix = (requestId: string) => `${DATA_ACCESS_JOB}:${requestId}`;
export const expireJobKey = (requestId: string) => `${DATA_EXPIRE_JOB}:${requestId}`;

export interface JobPayload {
  requestId: string;
}

/** The payload of a job, or null if it is not one of ours. */
export function readPayload(payload: unknown): JobPayload | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { requestId } = payload as Record<string, unknown>;
  return typeof requestId === "string" && requestId !== "" ? { requestId } : null;
}

// ---- What an erasure writes ----

/** What a person's name becomes, and what the pages call them afterwards. */
export const ERASED_NAME = "Erased person";
/**
 * What a comment, a description, an approval note or a line of history the
 * person wrote becomes. The same text is in the database trigger that lets an
 * erasure (and nothing else) change the activity log.
 */
export const REDACTED_TEXT = "[Removed on request]";

/** How long a backup is kept: KEEP in deploy/backup.sh (E11 S95), which a test compares. */
export const BACKUP_KEPT_DAYS = 30;
/**
 * What an erasure does not reach. "About", because the days are counted from one
 * backup to the next, and the storage lets go of a deleted file a day or two later.
 */
export const BACKUPS_TEXT = `Backups are not rewritten. Each one is deleted after about ${BACKUP_KEPT_DAYS} days, and the old data with it.`;

/** The address that takes the place of an erased person's. Never deliverable (.invalid), never reused. */
export const erasedEmail = (id: string) =>
  `erased-${id.replaceAll("-", "").slice(0, 16).toLowerCase()}@erased.invalid`;

/** The text fields of the activity log that hold what a person typed. */
export const WRITTEN_FIELDS = ["description", "checklist", "review"] as const;

/** DR-0007: the short code of a request. */
export const referenceOf = (number: number) => `DR-${String(number).padStart(4, "0")}`;

/** Whether what was typed is the person's exact email (case does not matter: emails are stored in lower case). */
export const emailMatches = (typed: unknown, email: string) =>
  typeof typed === "string" && typed.trim().toLowerCase() === email.toLowerCase();

// ---- Erasers: what else holds a person's data ----

/** What an eraser may do inside the erasure's transaction: raw statements, nothing else. */
export interface EraserTx {
  $executeRawUnsafe(query: string, ...values: unknown[]): PromiseLike<number>;
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): PromiseLike<T>;
}

export interface EraserContext {
  tx: EraserTx;
  workspaceId: string;
  /** Null for a person who was invited and never joined. */
  membershipId: string | null;
  userId: string | null;
  /** Their email as it was before the erasure. */
  email: string;
  name: string | null;
  /** Their phone number as it was, if they had one. */
  phone: string | null;
  /** Names and addresses they had before (S142), without what is somebody else's now. */
  former: { names: string[]; emails: string[] };
  now: Date;
}

/**
 * A place that holds a person's data, other than the ones this story knows
 * (D1). It runs inside the erasure's transaction, so a throw rolls everything
 * back; it returns how many items it removed or anonymised. E10's stored
 * messages are one (src/server/work/message-eraser.ts).
 */
export interface Eraser {
  key: string;
  /** "Stored inbound email text" */
  label: string;
  erase(context: EraserContext): Promise<number>;
}

// ---- The summary of an erasure ----

/** What an erasure did (counts) and what it left in place. Written once, when it is done. */
export interface ErasureSummary {
  /** What it removed or anonymised. */
  removed: {
    comments: number;
    descriptions: number;
    history: number;
    approvalNotes: number;
    notifications: number;
    sessions: number;
    whatsapp: number;
    invitations: number;
    emails: number;
    cells: number;
  };
  /** What stays. */
  kept: {
    tasks: number;
    history: number;
    mentions: number;
    /** The names of files the person uploaded: the files stay. */
    files: string[];
  };
  /** What other erasers added (E10's stored email text, when it is registered). */
  extra: { key: string; label: string; count: number }[];
}

const NUMBER_KEYS = {
  removed: [
    "comments",
    "descriptions",
    "history",
    "approvalNotes",
    "notifications",
    "sessions",
    "whatsapp",
    "invitations",
    "emails",
    "cells",
  ],
  kept: ["tasks", "history", "mentions"],
} as const;

export const emptySummary = (): ErasureSummary => ({
  removed: {
    comments: 0,
    descriptions: 0,
    history: 0,
    approvalNotes: 0,
    notifications: 0,
    sessions: 0,
    whatsapp: 0,
    invitations: 0,
    emails: 0,
    cells: 0,
  },
  kept: { tasks: 0, history: 0, mentions: 0, files: [] },
  extra: [],
});

const count = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;

/** The summary as stored text; a summary that is not ours reads as all zeros. */
export function readSummary(text: string | null): ErasureSummary {
  const summary = emptySummary();
  if (!text) return summary;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return summary;
  }
  if (typeof raw !== "object" || raw === null) return summary;
  const { removed, kept, extra } = raw as Record<string, unknown>;
  for (const key of NUMBER_KEYS.removed) {
    summary.removed[key] = count((removed as Record<string, unknown> | undefined)?.[key]);
  }
  for (const key of NUMBER_KEYS.kept) {
    summary.kept[key] = count((kept as Record<string, unknown> | undefined)?.[key]);
  }
  const files = (kept as { files?: unknown } | undefined)?.files;
  if (Array.isArray(files)) {
    summary.kept.files = files.filter((f): f is string => typeof f === "string").slice(0, 200);
  }
  if (Array.isArray(extra)) {
    summary.extra = extra.flatMap((item) => {
      const { key, label, count: n } = (item ?? {}) as Record<string, unknown>;
      return typeof key === "string" && typeof label === "string"
        ? [{ key, label, count: count(n) }]
        : [];
    });
  }
  return summary;
}

export const summaryText = (summary: ErasureSummary) => JSON.stringify(summary);

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** The lines under "Anonymised or removed" on the summary of a done erasure. */
export function removedLines(summary: ErasureSummary): string[] {
  const { removed: r } = summary;
  const lines = ["Account: name, email, phone"];
  const written: string[] = [];
  if (r.comments > 0) written.push(plural(r.comments, "comment"));
  if (r.descriptions > 0) written.push(plural(r.descriptions, "task description"));
  if (r.history > 0) written.push(plural(r.history, "history text", "history texts"));
  if (r.approvalNotes > 0) written.push(plural(r.approvalNotes, "approval note"));
  lines.push(
    written.length > 0
      ? `${written.join(", ")} redacted`
      : "No comments or descriptions to redact",
  );
  lines.push(`${plural(r.notifications, "notification")} and ${plural(r.sessions, "session")} deleted`);
  lines.push(`${plural(r.whatsapp, "queued WhatsApp message")} skipped`);
  lines.push(
    `${plural(r.invitations, "invitation")}, ${plural(r.emails, "sent-email record")} and ${plural(r.cells, "imported cell")} cleared`,
  );
  for (const item of summary.extra) lines.push(`${item.label}: ${plural(item.count, "item")} removed`);
  return lines;
}

/** The lines under "Left in place". */
export function keptLines(summary: ErasureSummary): string[] {
  const { kept: k } = summary;
  const lines = [
    `${plural(k.tasks, "task")} and ${plural(k.history, "history entry", "history entries")}, now showing "${ERASED_NAME}"`,
    `${plural(k.mentions, "comment")} by other people that mention them`,
    k.files.length > 0
      ? `Uploaded files (${k.files.length}): ${k.files.join(", ")}`
      : "Uploaded files: none",
    "This audit record, with no personal data",
  ];
  return lines;
}

// ---- Words ----

export const KIND_TEXT = { ACCESS: "Access copy", ERASURE: "Erasure" } as const;

/** "Member", "Client, Kapoor Interiors", "Invited Manager". */
export function roleText(
  role: string,
  options: { invited?: boolean; company?: string | null } = {},
): string {
  const label = role.charAt(0) + role.slice(1).toLowerCase();
  if (options.invited) return `Invited ${label.toLowerCase()}`;
  if (role === "CLIENT") return options.company ? `Client, ${options.company}` : "Client";
  return label;
}

export const STEP_TEXT = {
  gathering: "gathering the records about them",
  writing: "writing spreadsheets",
  packing: "packing the zip file",
} as const;

export const FAILED_AT_TEXT = {
  account: "anonymising the account",
  comments: "redacting comments",
  records: "clearing invitations, sent email and imported cells",
  other: "running",
} as const;

export const ACCESS_FAILURE_TEXT =
  "Something went wrong while the file was being made, so no download was made.";

/** "meera-kapoor-access-2026-12-21.zip", with the workspace's own day. */
export function accessZipName(person: { name: string | null; email: string }, now: Date): string {
  const base = person.name?.trim() || person.email.split("@")[0] || "person";
  const slug = base
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return `${slug || "person"}-access-${localToday(now).toISOString().slice(0, 10)}.zip`;
}

/** One spreadsheet of an access copy. */
export interface AccessTable {
  /** csv/<file>.csv */
  file: string;
  label: string;
  columns: string[];
  rows: Record<string, unknown>[];
}

export interface AccessReadme {
  workspaceName: string;
  person: string;
  madeAt: Date;
  requestedBy: string;
  tables: { file: string; label: string; count: number }[];
}

/** What stands in a copy where a message had a personal link. */
export const LINK_REMOVED = "[personal link taken out]";
/** Approval links, and invitation, sign-in and address links. */
const PERSONAL_LINK = /https?:\/\/[^\s"<>]*(?:\/approve\/|[?&]token=)[^\s"<>]*/gi;

/**
 * A stored message without its personal links: whoever has one can act as the
 * person, and the copy goes to an Admin. Texts inside lists and objects too.
 */
export function withoutPersonalLinks(value: unknown): unknown {
  if (typeof value === "string") return value.replace(PERSONAL_LINK, LINK_REMOVED);
  if (Array.isArray(value)) return value.map(withoutPersonalLinks);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, part]) => [key, withoutPersonalLinks(part)]),
    );
  }
  return value;
}

/** The README of an access copy. Plain text. */
export function accessReadme(input: AccessReadme): string {
  return [
    `Access copy for ${input.person} from ${input.workspaceName}`,
    `Made on ${utcMoment(input.madeAt)} by ${input.requestedBy}.`,
    "",
    "What is in this zip",
    "-------------------",
    "README.txt   This file.",
    "data.json    Every record below as one JSON file: { tables: { <name>: [ records ] } }.",
    "csv/         One spreadsheet (CSV, UTF-8) for each kind of record:",
    ...input.tables.map(
      (table) => `  csv/${table.file}.csv   ${table.label} (${plural(table.count, "record")})`,
    ),
    "",
    "Notes",
    "-----",
    "- Only records about this person are here: their profile, what they wrote, their tasks, what was sent to them, their settings and their consent records.",
    "- Not here: the files they uploaded, the text of comments in which others mention them, the addresses of people they invited, and sign-in emails (deleted after about a week).",
    "- Personal links in messages, such as approval links, are taken out: whoever has one can act as the person.",
    "- Other people's names appear only where they are part of these records, such as the author of a comment on their task.",
    "- Times are in UTC (ISO 8601).",
    "- A cell that would run as a formula when opened in a spreadsheet starts with an apostrophe.",
    "- Nothing from any other workspace is in this file.",
    "",
  ].join("\r\n");
}

// ---- Choosing a person ----

export interface SubjectChoice {
  /** "member:<id>" or "invited:<id>" */
  value: string;
  name: string | null;
  email: string;
  roleText: string;
  you: boolean;
  /** Why an erasure of this person is refused, as far as the workspace shows (the server checks again). */
  erasable: "self" | "last-admin" | null;
}

export const choiceValue = (kind: "member" | "invited", id: string) => `${kind}:${id}`;

export function readChoice(value: unknown): { kind: "member" | "invited"; id: string } | null {
  if (typeof value !== "string") return null;
  const at = value.indexOf(":");
  const kind = value.slice(0, at);
  const id = value.slice(at + 1);
  if ((kind !== "member" && kind !== "invited") || id === "" || id.length > 100) return null;
  return { kind, id };
}

/** "Priya Nair (priya.nair@brightside.example)", with " - you" for the Admin themself. */
export const choiceLabel = (choice: Pick<SubjectChoice, "name" | "email" | "you">) =>
  `${choice.name?.trim() ? `${choice.name.trim()} (${choice.email})` : choice.email}${choice.you ? " - you" : ""}`;

/** Whether a typed search finds the person: part of their name or email, any case. */
export function choiceMatches(choice: Pick<SubjectChoice, "name" | "email">, search: string): boolean {
  const needle = search.trim().toLowerCase();
  if (needle === "") return true;
  return (
    (choice.name ?? "").toLowerCase().includes(needle) || choice.email.toLowerCase().includes(needle)
  );
}
