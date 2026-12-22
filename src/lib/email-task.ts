// A task made from a forwarded email (E10 S82). Pure: field mapping, who the
// client and owner are, how an attachment that broke an upload rule is worded.
import { composed } from "./client-work";
import { fileProblem, cleanFileName, sizeLabel, MAX_FILE_BYTES } from "./deliverable";
import { BLANK } from "./sign-up";
import { cleanDescription, DESCRIPTION_MAX_LENGTH, TITLE_MAX_LENGTH } from "./task";

export const NO_SUBJECT = "(no subject)";
export const DESCRIPTION_CUT_NOTE = "[The rest is in the original message.]";

const characters = (text: string) => [...text].length;

/** The subject as a title: one line, at most 200 characters, cut with an ellipsis. */
export function titleFromSubject(subject: string): string {
  const one = (composed(subject) as string)
    .toWellFormed()
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (one.replace(BLANK, "") === "") return NO_SUBJECT;
  const parts = [...one];
  if (parts.length <= TITLE_MAX_LENGTH) return one;
  return `${parts.slice(0, TITLE_MAX_LENGTH - 1).join("").trimEnd()}\u2026`;
}

/**
 * The plain-text body as a description. The task holds at most 10,000
 * characters; a longer body is cut there with a note, and the original message
 * keeps all of it.
 */
export function descriptionFromText(text: string): string {
  const clean = cleanDescription(text.toWellFormed());
  if (characters(clean) <= DESCRIPTION_MAX_LENGTH) return clean;
  const room = DESCRIPTION_MAX_LENGTH - characters(DESCRIPTION_CUT_NOTE) - 2;
  return `${[...clean].slice(0, room).join("").trimEnd()}\n\n${DESCRIPTION_CUT_NOTE}`;
}

/** The client of a new task: the address's project's client, else what the sender stands for. */
export function resolveClient(input: {
  /** The client of the project the address belongs to; null for the workspace address. */
  projectClientId: string | null;
  /** The allowed sender that let the message in, if it names a client. */
  senderClientId: string | null;
}): string | null {
  return input.projectClientId ?? input.senderClientId;
}

/** A task made from email that has no client yet needs triage. */
export const needsTriage = (task: { fromEmail: boolean; clientId: string | null }) =>
  task.fromEmail && task.clientId === null;

interface Person {
  id: string;
  role: string;
  deactivatedAt: Date | null;
}

/**
 * The owner of a new task: the client's first active Manager, else the first
 * active Admin (people are oldest first). Null when there is neither.
 */
export function chooseOwner(input: {
  managerIds: readonly string[];
  people: readonly Person[];
}): string | null {
  const active = input.people.filter((person) => person.deactivatedAt === null);
  const manager = input.managerIds
    .map((id) => active.find((person) => person.id === id && person.role === "MANAGER"))
    .find((person) => person !== undefined);
  if (manager) return manager.id;
  return active.find((person) => person.role === "ADMIN")?.id ?? null;
}

// ---- The sender ----

/** The display name of `Name <a@b.example>`, or null. */
export function senderName(raw: string): string | null {
  const angle = raw.indexOf("<");
  if (angle < 0) return null;
  const name = raw
    .slice(0, angle)
    .replace(/^[\s"']+|[\s"']+$/g, "")
    .replace(/\p{Cc}/gu, " ")
    .trim();
  return name === "" ? null : name.slice(0, 120);
}

/** "Name <a@b.example>" or just the address. */
export const senderText = (name: string | null, address: string) =>
  name ? `${name} <${address}>` : address;

// ---- Attachments ----

export type SkipReason = "too_large" | "type" | "empty" | "no_content" | "no_rights";

/** The first rule an attachment breaks before its content is read, or null. */
export function attachmentSkip(input: {
  name: string;
  size: number;
  hasContent: boolean;
}): SkipReason | null {
  if (input.size > MAX_FILE_BYTES) return "too_large";
  if (!input.hasContent) return input.size > 0 ? "no_content" : "empty";
  return fileProblem(input.name, input.size) === null ? null : input.size <= 0 ? "empty" : "type";
}

/** The name that is shown for an attachment: cleaned, never empty. */
export const shownFileName = (name: string) => cleanFileName(name) ?? "unnamed file";

export const encodeSkipped = (reason: SkipReason, name: string) =>
  `${reason}|${shownFileName(name)}`;

export function decodeSkipped(entry: string): { reason: SkipReason; name: string } {
  const bar = entry.indexOf("|");
  const reason = bar < 0 ? "type" : entry.slice(0, bar);
  const known: SkipReason[] = ["too_large", "type", "empty", "no_content", "no_rights"];
  return {
    reason: known.find((r) => r === reason) ?? "type",
    name: bar < 0 ? entry : entry.slice(bar + 1),
  };
}

/** Why a file was not added, in words, with the size when it is known. */
export function skipWords(reason: SkipReason, size: number | null): string {
  switch (reason) {
    case "too_large":
      return size
        ? `is ${sizeLabel(size)}, over the ${sizeLabel(MAX_FILE_BYTES)} limit`
        : `is over the ${sizeLabel(MAX_FILE_BYTES)} limit`;
    case "empty":
      return "is empty";
    case "no_content":
      return "was not included in the email";
    case "no_rights":
      return "was not added: the sender may not add files to this task";
    default:
      return "is a type of file that is not allowed";
  }
}

/** "1 attachment was not added." */
export const skippedHeading = (count: number) =>
  `${count} ${count === 1 ? "attachment was" : "attachments were"} not added.`;
