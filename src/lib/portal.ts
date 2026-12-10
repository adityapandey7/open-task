// What the client portal says about dates, statuses and comments (S33). Pure:
// shared by the server and the pages.
import { weekdayDay } from "./dates";
import { checkComment, COMMENT_MAX_LENGTH, type TextCheck } from "./task-activity";
import { cleanDescription } from "./task";

/** Midnight UTC of a "2026-12-15" day. */
export const parseDay = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** "Tue 15 Dec" */
export const dueShort = (iso: string) => weekdayDay(parseDay(iso));

/** "Tue 15 Dec 2026" */
export const dueFull = (iso: string) => {
  const date = parseDay(iso);
  return `${weekdayDay(date)} ${date.getUTCFullYear()}`;
};

/**
 * Past its due day and still open. A finished task is never overdue; `today`
 * is the workspace's calendar day (see work-day.ts).
 */
export const isOverdue = (
  dueDate: string | null,
  category: string,
  today: Date,
): boolean =>
  dueDate !== null && category !== "DONE" && parseDay(dueDate) < today;

const PILLS: Record<string, string> = {
  NOT_STARTED: "pill",
  ACTIVE: "pill active",
  WAITING: "pill waiting",
  PARKED: "pill parked",
  DONE: "pill done",
};

/** A status coloured by what it means rather than by what it is called. */
export const pillClass = (category: string): string =>
  PILLS[category] ?? "pill";

export const EMPTY_COMMENT = "Write a comment before posting.";

/** A comment as a client writes it: the staff rule, in the portal's words. */
export function checkPortalComment(input: unknown): TextCheck {
  const checked = checkComment(input);
  if (checked.status !== "invalid") return checked;
  const length =
    typeof input === "string" ? [...cleanDescription(input)].length : 0;
  if (length > COMMENT_MAX_LENGTH) {
    const count = (n: number) => n.toLocaleString("en-US");
    return {
      status: "invalid",
      error: `Comments can be up to ${count(COMMENT_MAX_LENGTH)} characters. Yours is ${count(length)}. Shorten it to post.`,
    };
  }
  return { status: "invalid", error: EMPTY_COMMENT };
}
