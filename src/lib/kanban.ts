// The Kanban view (E06 S55): how many cards a column shows, where a moved card
// goes, what each view's address is, and the words for a move that was refused.
// Pure: no I/O.
import { formatCount } from "./dashboard";
import { EMPTY_QUERY, type TaskQuery, type View } from "./task-query";

/** Cards a column loads at first, and each "Show 50 more" after that. */
export const COLUMN_PAGE = 50;
/** No column is read further than this, so a hostile offset stays cheap. */
export const MAX_COLUMN_SKIP = 10_000;

/** A usable offset into a column, or null. */
export const readSkip = (value: unknown): number | null =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= 0 &&
  value <= MAX_COLUMN_SKIP
    ? value
    : null;

/**
 * The board's own query: the filters only. Columns are the grouping and each
 * column has its own "Show more", so group, page and order do not apply.
 */
export const boardQuery = (query: TaskQuery): TaskQuery => ({
  ...query,
  view: "kanban",
  group: EMPTY_QUERY.group,
  month: null,
  page: 1,
  order: EMPTY_QUERY.order,
});

/**
 * The Calendar's own query (S56): the filters and the month. Days are the
 * grouping and the order, and there are no pages.
 */
export const calendarQuery = (query: TaskQuery): TaskQuery => ({
  ...query,
  view: "calendar",
  group: EMPTY_QUERY.group,
  page: 1,
  order: EMPTY_QUERY.order,
});

/** Where the view switcher's link for `view` goes: every filter is kept. */
export function viewQuery(query: TaskQuery, view: View): TaskQuery {
  if (view === "kanban") return boardQuery(query);
  if (view === "calendar") return calendarQuery(query);
  // The month is the Calendar's alone.
  return { ...query, view, month: null, page: 1 };
}

/** What the switcher calls each view, in its order. */
export const VIEW_LABELS: Record<View, string> = {
  list: "List",
  kanban: "Kanban",
  calendar: "Calendar",
};

/** The fields of a card its place in a column depends on. */
export interface Placed {
  key: string;
  /** YYYY-MM-DD, or null without a due date. */
  dueIso: string | null;
}

const numberOf = (key: string) => Number(key.slice(2));

/** Due date first (no date last), then ID: the order of a column. */
export function comesBefore(a: Placed, b: Placed): boolean {
  if (a.dueIso !== b.dueIso) {
    if (a.dueIso === null) return false;
    if (b.dueIso === null) return true;
    return a.dueIso < b.dueIso;
  }
  return numberOf(a.key) < numberOf(b.key);
}

/** The cards with `card` in its place; a card already there is replaced. */
export function placeCard<T extends Placed>(cards: readonly T[], card: T): T[] {
  const rest = cards.filter((one) => one.key !== card.key);
  const at = rest.findIndex((one) => comesBefore(card, one));
  return at === -1 ? [...rest, card] : [...rest.slice(0, at), card, ...rest.slice(at)];
}

/** Cards appended to a column, leaving out any it already shows. */
export function appendCards<T extends Placed>(
  cards: readonly T[],
  more: readonly T[],
): T[] {
  const shown = new Set(cards.map((card) => card.key));
  return [...cards, ...more.filter((card) => !shown.has(card.key))];
}

/** Why a card's menu is greyed for a Member or Guest who only watches it. */
export const WATCH_ONLY =
  "You can move only tasks you own. You are watching this one.";

/** What a refused or failed move says on the card. */
export function refusalText(
  outcome: string,
  key: string,
  to: string,
  /** How many open subtasks stopped a completion (E08 S64). */
  open = 0,
): string {
  switch (outcome) {
    case "open-subtasks":
      return `Not moved to ${to}: ${open} open ${open === 1 ? "subtask" : "subtasks"}. Complete them first, or open the task to confirm.`;
    case "needs-deliverable":
      return `Not moved. No deliverable is attached, which ${to} needs.`;
    case "review-pending":
      return `Not moved. ${key} is under review. Only someone who could decide the review can complete it.`;
    case "changed":
      return `Not moved. Someone else changed ${key} after the board loaded. The board now shows the latest.`;
    case "denied":
      return `Not moved. You may not change the status of ${key}.`;
    default:
      return "Not moved. Something went wrong on our side. Try again.";
  }
}

/** "62 tasks in 7 columns". */
export const boardSummary = (total: number, columns: number) =>
  `${formatCount(total)} ${total === 1 ? "task" : "tasks"} in ${columns} ${columns === 1 ? "column" : "columns"}`;
