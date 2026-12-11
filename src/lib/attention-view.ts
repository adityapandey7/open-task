// What the attention panel (S48) says: the four groups' titles, the reason
// line of each row with real elapsed time, and how the panel as a whole reads
// from its groups. Pure.
import { dayLabel, filtersOnly, formatCount } from "./dashboard";
import { taskKey } from "./task";
import {
  ATTENTION_RULES,
  attentionQuery,
  type AttentionRule,
  type TaskQuery,
} from "./task-query";
import { daysBetween, localToday } from "./work-day";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export interface GroupText {
  title: string;
  hint: string;
  /** Said instead of rows when the group holds nothing. */
  zero: string;
}

export const GROUP_TEXT: Record<AttentionRule, GroupText> = {
  overdue: {
    title: "Overdue",
    hint: "Due before today and not completed.",
    zero: "Nothing is overdue.",
  },
  "in-review": {
    title: "In review for more than 3 days",
    hint: "Under review for over 72 hours, counted from the last status change.",
    zero: "Nothing has been in review for more than 3 days.",
  },
  "pending-approval": {
    title: "Pending client approval",
    hint: "Sent to the client, no decision yet. Oldest first.",
    zero: "No client is being waited on.",
  },
  "not-updated": {
    title: "Not updated in 7 days",
    hint: "No edit to the task in 7 days. Comments do not count.",
    zero: "Everything was updated in the last 7 days.",
  },
};

export { ATTENTION_RULES };

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

/** "7 days", "3 days 5 hours", "5 hours": elapsed time, never calendar days. */
export function elapsedText(from: Date, now: Date): string {
  const ms = Math.max(0, now.getTime() - from.getTime());
  const days = Math.floor(ms / DAY_MS);
  const hours = Math.floor((ms % DAY_MS) / HOUR_MS);
  if (days === 0 && hours === 0) return "less than an hour";
  return [days > 0 && plural(days, "day"), hours > 0 && plural(hours, "hour")]
    .filter(Boolean)
    .join(" ");
}

/** What a data line holds, as far as the reason needs. */
export interface LineFacts {
  number: number;
  title: string;
  dueDate: Date | null;
  statusChangedAt: Date;
  updatedAt: Date;
  requestedAt: Date | null;
  owner: { name: string | null; email: string };
  client: { name: string } | null;
  project: { name: string } | null;
}

export interface AttentionRow {
  key: string;
  title: string;
  client: string | null;
  project: string | null;
  owner: string;
  /** "Due 2 Dec, 9 days overdue" */
  why: string;
  /** Overdue reads in the danger colour. */
  urgent: boolean;
}

/** The reason line, with the real elapsed time as of `now`. */
export function reasonOf(
  rule: AttentionRule,
  line: LineFacts,
  now: Date,
): string {
  switch (rule) {
    case "overdue": {
      if (!line.dueDate) return "Overdue";
      const late = daysBetween(line.dueDate, localToday(now));
      return `Due ${dayLabel(line.dueDate).replace(/^\w+ /, "")}, ${plural(
        Math.max(late, 1),
        "day",
      )} overdue`;
    }
    case "in-review":
      return `In review for ${elapsedText(line.statusChangedAt, now)}`;
    case "pending-approval": {
      const sent = line.requestedAt ?? line.statusChangedAt;
      return `Sent ${dayLabel(localToday(sent))}, waiting ${elapsedText(sent, now)}`;
    }
    case "not-updated":
      return `Last updated ${dayLabel(localToday(line.updatedAt))}, ${elapsedText(
        line.updatedAt,
        now,
      )} ago`;
  }
}

export function attentionRow(
  rule: AttentionRule,
  line: LineFacts,
  now: Date,
): AttentionRow {
  return {
    key: taskKey(line.number),
    title: line.title,
    client: line.client?.name ?? null,
    project: line.project?.name ?? null,
    owner: line.owner.name ?? line.owner.email,
    why: reasonOf(rule, line, now),
    urgent: rule === "overdue",
  };
}

/** A group as the page gets it: its full count and its worst rows. */
export interface AttentionGroup {
  rule: AttentionRule;
  count: number;
  rows: AttentionRow[];
}

/** "7 tasks", for the count's accessible name and the link. */
export const countName = (count: number): string =>
  `${formatCount(count)} ${count === 1 ? "task" : "tasks"}`;

/**
 * The group a query is exactly the "View all" of, or null. Only the filters
 * count, as for the summary cards.
 */
export function attentionOf(query: TaskQuery): AttentionRule | null {
  const text = filtersOnly(query);
  return (
    ATTENTION_RULES.find((rule) => filtersOnly(attentionQuery(rule)) === text) ??
    null
  );
}

/** Every group loaded and none holds a task. */
export const allClear = (groups: readonly AttentionGroup[]): boolean =>
  groups.length === ATTENTION_RULES.length &&
  groups.every((group) => group.count === 0);
