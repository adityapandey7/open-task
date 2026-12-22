// Tags, comments and mentions: shared by the task page and the server.
import { composed } from "./client-work";
import { BLANK, CONTROL, PASTED } from "./sign-up";
import { taskCount } from "./status";
import { cleanDescription } from "./task";

export const TAG_MAX_LENGTH = 30;
export const TAGS_PER_TASK = 10;
export const TOO_MANY_TAGS = `A task can have up to ${TAGS_PER_TASK} tags.`;
export const COMMENT_MAX_LENGTH = 5_000;
export const COMMENTS_SHOWN = 50;
export const HISTORY_SHOWN = 20;
/** More than anyone would write; stops a forged call asking for thousands. */
export const MENTIONS_MAX = 50;

export type TextCheck =
  | { status: "ok"; value: string }
  | { status: "invalid"; error: string }
  /** Something the page cannot produce. */
  | { status: "malformed" };

// Counted in characters, not UTF-16 units, as the database does.
const length = (value: string) => [...value].length;

export function checkTag(input: unknown): TextCheck {
  if (typeof input !== "string") return { status: "malformed" };
  const value = (composed(input) as string)
    .replace(PASTED, " ")
    .replace(/ {2,}/g, " ")
    .trim();
  if (CONTROL.test(value) || !value.isWellFormed()) {
    return { status: "malformed" };
  }
  if (value.replace(BLANK, "") === "") {
    return { status: "invalid", error: "Enter a tag." };
  }
  return length(value) > TAG_MAX_LENGTH
    ? { status: "invalid", error: `Use ${TAG_MAX_LENGTH} characters or fewer.` }
    : { status: "ok", value };
}

/** Why a tag was not removed: tasks took it up meanwhile (S107). */
export const nowUsed = (tag: string, tasks: number) =>
  `${taskCount(tasks)} now ${tasks === 1 ? "uses" : "use"} ${tag}, so it was not removed.`;

/** A comment is plain text, kept as typed apart from what cannot be shown. */
export function checkComment(input: unknown): TextCheck {
  if (typeof input !== "string") return { status: "malformed" };
  const value = cleanDescription(input);
  if (!value.isWellFormed()) return { status: "malformed" };
  if (value.replace(BLANK, "") === "") {
    return { status: "invalid", error: "Write a comment first." };
  }
  const long = length(value);
  const count = (n: number) => n.toLocaleString("en-US");
  return long > COMMENT_MAX_LENGTH
    ? {
        status: "invalid",
        error: `Use ${count(COMMENT_MAX_LENGTH)} characters or fewer (you have ${count(long)}).`,
      }
    : { status: "ok", value };
}

export interface Part {
  text: string;
  mention: boolean;
}

/** The body cut at each "@Name" of someone mentioned, longest name first. */
export function splitMentions(body: string, names: string[]): Part[] {
  const wanted = [...new Set(names)]
    .sort((a, b) => b.length - a.length)
    .map((name) => `@${name}`);
  const parts: Part[] = [];
  let plain = "";
  for (let at = 0; at < body.length; ) {
    const found = wanted.find((mention) => body.startsWith(mention, at));
    if (!found) {
      plain += body[at];
      at += 1;
      continue;
    }
    if (plain) parts.push({ text: plain, mention: false });
    parts.push({ text: found, mention: true });
    plain = "";
    at += found.length;
  }
  if (plain) parts.push({ text: plain, mention: false });
  return parts;
}

/** What is being typed after an "@" that ends at the caret, if anything. */
export function mentionQuery(
  text: string,
  caret: number,
): { start: number; query: string } | null {
  const match = /(?:^|\s)@([^@\n]{0,60})$/.exec(text.slice(0, caret));
  if (!match) return null;
  return { start: caret - match[1].length - 1, query: match[1] };
}

/** Whether the name, or one of its words, starts with what was typed. */
export function matchesName(name: string, query: string): boolean {
  const lower = name.toLowerCase();
  const wanted = query.toLowerCase();
  return (
    lower.startsWith(wanted) ||
    lower.split(" ").some((word) => word.startsWith(wanted))
  );
}
