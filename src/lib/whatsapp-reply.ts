// Reading a WhatsApp reply (E10 S88). Pure: no I/O. The words are read by the same
// parser as email (`parseReply`, S84); what is added here is how the task is
// named (a task ID in the text) and the reasons and wording that are WhatsApp's.
import { MAX_FILE_BYTES, sizeLabel } from "./deliverable";
import { taskNumber } from "./task";
import { WORKSPACE_TZ } from "./work-day";

/** Body of a webhook request: at most 5 MB for WhatsApp (media, E10 S89). */
export const MAX_WHATSAPP_BYTES = 5 * 1024 * 1024;

/**
 * The task a message names with its ID ("T-322 Done", "#t-322: need 2 more
 * days"), and the rest of the text with the ID taken out so that the parser sees
 * only what was asked. The first ID wins. Not a lookup: the number may belong to
 * no task, or to a task the sender cannot see.
 */
export function extractTextTaskRef(text: string): { number: number; rest: string } | null {
  const found = /(?:^|[^A-Za-z0-9-])#?(T-[0-9]{1,9})(?![0-9A-Za-z-])/i.exec(text);
  if (!found) return null;
  const number = taskNumber(found[1].toUpperCase());
  if (number === null) return null;
  const start = found.index + found[0].indexOf(found[1]);
  const hash = found[0].includes("#") ? 1 : 0;
  // The punctuation that joined the ID to its neighbours goes with it.
  const before = text.slice(0, start - hash).replace(/[\s:,;.\-]+$/, "");
  const after = text.slice(start + found[1].length).replace(/^[\s:,;.\-]+/, "");
  const rest = `${before} ${after}`
    .replace(/^[\s:,;.\-]+|[\s:,;.\-]+$/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  return { number, rest };
}

// ---- What is stored about a WhatsApp message (InboundMessage.reason) ----

export const WHATSAPP_REASONS = {
  /** Not a staff number with WhatsApp on and the replies text reviewed. */
  notRegistered: "wa_not_registered",
  /** The one "send the task ID" reply was sent. */
  idRequested: "wa_id_requested",
  /** The same, but a reply to this number went out in the last hour. */
  idNoReply: "wa_id_no_reply",
  // A message with a photo or file that was not stored (E10 S89). The row is
  // listed by S80 as "Photo not stored: <why>".
  photoNoTask: "wa_photo_no_task",
  photoTooLarge: "wa_photo_too_large",
  photoType: "wa_photo_type",
  photoNoRights: "wa_photo_no_rights",
  photoClosed: "wa_photo_closed",
  photoUnreadable: "wa_photo_unreadable",
} as const;

/** The photo reasons above. */
export const PHOTO_REASONS: readonly string[] = [
  WHATSAPP_REASONS.photoNoTask,
  WHATSAPP_REASONS.photoTooLarge,
  WHATSAPP_REASONS.photoType,
  WHATSAPP_REASONS.photoNoRights,
  WHATSAPP_REASONS.photoClosed,
  WHATSAPP_REASONS.photoUnreadable,
];

/** At most one "send the task ID" reply to a number in this time. */
export const ASK_WINDOW_MS = 60 * 60 * 1000;

/** What the one reply says; free text inside the window the person's own message opened. */
export const TASK_ID_ASK_TEXT =
  "I could not tell which task you mean, so nothing was changed. Send the task ID with your message, for example T-322 Done. You will find the ID in your reminders and at the top of each task.";

/** What a message that quotes a reminder is kept as answering: "In reply to reminder for T-318". */
export const reminderSubject = (key: string) => `reminder for ${key}`;

/** The History line of a WhatsApp message that changed nothing (field `emailReply`). */
export const WHATSAPP_NOT_APPLIED_WORDS = {
  no_rights: "WhatsApp message not applied: sender cannot edit this task",
  closed: "WhatsApp message not applied: task already completed",
} as const;

/** The reason column as the S80 list words it, for the reasons that are WhatsApp's. */
export function whatsappReasonLabel(
  reason: string | null,
): { text: string; tone: "warn" | "grey" } | null {
  if (reason === WHATSAPP_REASONS.notRegistered) {
    return { text: "Number not registered", tone: "warn" };
  }
  if (reason === WHATSAPP_REASONS.idRequested) {
    return { text: "No task identified: ID requested", tone: "grey" };
  }
  if (reason === WHATSAPP_REASONS.idNoReply) {
    return { text: "No task identified, no reply sent", tone: "grey" };
  }
  switch (reason) {
    case WHATSAPP_REASONS.photoNoTask:
      return { text: "Photo not stored: no task identified", tone: "warn" };
    case WHATSAPP_REASONS.photoTooLarge:
      return {
        text: `Photo not stored: too large (limit ${sizeLabel(MAX_FILE_BYTES)})`,
        tone: "warn",
      };
    case WHATSAPP_REASONS.photoType:
      return { text: "Photo not stored: file type not allowed", tone: "warn" };
    case WHATSAPP_REASONS.photoNoRights:
      return { text: "Photo not stored: sender cannot edit this task", tone: "warn" };
    case WHATSAPP_REASONS.photoClosed:
      return { text: "Photo not stored: task already completed", tone: "warn" };
    case WHATSAPP_REASONS.photoUnreadable:
      return { text: "Photo not stored: the file could not be read", tone: "warn" };
  }
  return null;
}

// ---- Photos and files (E10 S89) ----

/** Why one file of a message was not stored (the S21 rules, plus "not received"). */
export type FileProblem = "too_large" | "type" | "unreadable" | "no_rights";

/** The one reply to a registered sender whose file broke the upload rules. */
export const PHOTO_REPLY_TEMPLATE = "photo_not_added";

/**
 * What the one short reply says, from the template's params (`key`, `problem`,
 * `size` when known). The S21 messages are reused, with the limit actually
 * enforced.
 */
export function photoReplyText(params: Record<string, string>): string {
  const key = params.key || "the task";
  if (params.problem === "too_large") {
    const size = Number(params.size);
    const was = size > 0 ? `That file is ${sizeLabel(size)}. ` : "That file is too large. ";
    return `${was}The limit is ${sizeLabel(MAX_FILE_BYTES)}, so it was not added to ${key}. Add a link on the task instead.`;
  }
  return `That type of file is not allowed, so it was not added to ${key}. Allowed: PDF, PNG, JPG, GIF, WebP, Word, Excel, PowerPoint, CSV, text or MP4.`;
}

const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "video/mp4": "mp4",
  "text/plain": "txt",
  "text/csv": "csv",
};

const two = (value: number) => String(value).padStart(2, "0");

/**
 * The name WhatsApp does not give a photo: "WhatsApp photo 2026-12-22 0914.jpg",
 * in the workspace's own day and time. The nth file of one message adds " (n)".
 * An unknown type keeps no extension, so the upload rules turn it away.
 */
export function madeUpFileName(at: Date, mimeType: string, index = 0): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: WORKSPACE_TZ,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, Number(value)]),
  );
  const mime = mimeType.toLowerCase().split(";")[0].trim();
  const extension = MIME_EXTENSIONS[mime] ?? mime.split("/")[1]?.replace(/[^a-z0-9]/g, "") ?? "";
  const kind = mime.startsWith("image/") ? "photo" : "file";
  const stamp = `${parts.year}-${two(parts.month)}-${two(parts.day)} ${two(parts.hour)}${two(parts.minute)}`;
  const nth = index > 0 ? ` (${index + 1})` : "";
  return `WhatsApp ${kind} ${stamp}${nth}${extension ? `.${extension}` : ""}`;
}

/** History line field value for a file that was not stored: `file|<problem>|<bytes>|<name>`. */
export const encodeFileNote = (problem: FileProblem, size: number, name: string) =>
  `file|${problem}|${Math.max(0, Math.floor(size))}|${name}`;

export function decodeFileNote(
  value: string | null,
): { problem: FileProblem; size: number; name: string } | null {
  if (!value?.startsWith("file|")) return null;
  const [, problem, size, ...name] = value.split("|");
  if (problem !== "too_large" && problem !== "type" && problem !== "unreadable" && problem !== "no_rights") {
    return null;
  }
  return { problem, size: Number(size) || 0, name: name.join("|") };
}

/** The History line of a WhatsApp photo that changed nothing (field `emailReply`). */
export const PHOTO_NOT_APPLIED_WORDS = {
  photo_no_rights: "WhatsApp photo not added: sender cannot edit this task",
  photo_closed: "WhatsApp photo not added: task already completed",
} as const;

/** The History line of a file refused by the upload rules. */
export const fileNoteWords = (problem: FileProblem): string =>
  `WhatsApp file not added: ${
    problem === "too_large"
      ? "too large"
      : problem === "type"
        ? "file type not allowed"
        : problem === "no_rights"
          ? "sender cannot add files to this task"
          : "the file could not be read"
  }`;

/** The reason column for a message whose every file was refused for this problem. */
export const photoReasonOf = (problem: FileProblem): string =>
  problem === "too_large"
    ? WHATSAPP_REASONS.photoTooLarge
    : problem === "type"
      ? WHATSAPP_REASONS.photoType
      : problem === "no_rights"
        ? WHATSAPP_REASONS.photoNoRights
        : WHATSAPP_REASONS.photoUnreadable;

/** "+91 98765 43210" as "+91 ••••• •3210": only the last four digits stay. */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  const country = phone.startsWith("+91") ? "+91" : "";
  const last = digits.slice(-4);
  return `${country} \u2022\u2022\u2022\u2022\u2022 \u2022${last}`.trim();
}
