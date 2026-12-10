// Shared by the status settings screen (S23) and the server. Behaviour goes by a
// status's category, never by its name.
import { composed } from "./client-work";
import { checkName, type NameCheck } from "./sign-up";

export const CATEGORIES = [
  "NOT_STARTED",
  "ACTIVE",
  "WAITING",
  "PARKED",
  "DONE",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  NOT_STARTED: "Not started",
  ACTIVE: "Active",
  WAITING: "Waiting",
  PARKED: "Parked",
  DONE: "Completed",
};

export const STATUS_NAME_MAX_LENGTH = 40;
export const MAX_STATUSES = 20;

export function checkStatusName(value: unknown): NameCheck {
  const check = checkName(composed(value), "Enter a name.");
  if (check.status !== "ok") return check;
  // Counted in characters, as the database does.
  return [...check.name].length > STATUS_NAME_MAX_LENGTH
    ? {
        status: "invalid",
        error: `Use ${STATUS_NAME_MAX_LENGTH} characters or fewer.`,
      }
    : check;
}

interface Listed {
  id: string;
  category: Category;
  /** A job the app gives the status; absent counts as none. */
  role?: StatusRole | null;
}

/**
 * REVIEW: where "Send for review" puts a task. CHANGES: where a manager's
 * "Request changes" puts it. CLIENT_REVIEW: where "Send to client" puts it
 * while the client decides.
 */
export type StatusRole = "REVIEW" | "CHANGES" | "CLIENT_REVIEW";

/** What the status is for, as the settings screen says it. */
export const ROLE_DUTIES: Record<StatusRole, string> = {
  REVIEW: "the status tasks are sent to for review",
  CHANGES: "the status tasks move to when changes are requested",
  CLIENT_REVIEW: "the status tasks move to while the client decides",
};

/** "The status tasks are sent to for review." */
export const roleNote = (role: StatusRole) =>
  `${ROLE_DUTIES[role][0].toUpperCase()}${ROLE_DUTIES[role].slice(1)}.`;

/** Why a status cannot go, or null if it can. */
export function removalBlock(
  statuses: readonly Listed[],
  id: string,
): "last-in-category" | "last-with-role" | null {
  const found = statuses.find((status) => status.id === id);
  if (!found) return null;
  const others = statuses.filter((s) => s.id !== id);
  if (!others.some((s) => s.category === found.category)) {
    return "last-in-category";
  }
  if (found.role && !others.some((s) => s.role === found.role)) {
    return "last-with-role";
  }
  return null;
}

/** Every category keeps a status, and so does every role in use. */
export const mayRemove = (statuses: readonly Listed[], id: string) =>
  statuses.some((s) => s.id === id) && removalBlock(statuses, id) === null;

/** Where a new status goes: after the last of its category, else at the end. */
export function insertionIndex(
  statuses: readonly Listed[],
  category: Category,
): number {
  const last = statuses.map((s) => s.category).lastIndexOf(category);
  return last === -1 ? statuses.length : last + 1;
}

/** The list with one status a place up or down; unchanged at either end. */
export function moved<T extends { id: string }>(
  statuses: readonly T[],
  id: string,
  direction: "up" | "down",
): T[] {
  const list = [...statuses];
  const from = list.findIndex((status) => status.id === id);
  const to = from + (direction === "up" ? -1 : 1);
  if (from === -1 || to < 0 || to >= list.length) return list;
  [list[from], list[to]] = [list[to], list[from]];
  return list;
}

/** What tasks moved into a category will count as. */
export const countsAs = (category: Category) =>
  CATEGORY_LABELS[category].toLowerCase();

export const taskCount = (count: number) =>
  `${count} ${count === 1 ? "task" : "tasks"}`;
