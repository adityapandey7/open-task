// Saved views (E06 S52): a person's saved filters and grouping for one page.
// What a name may be, how a view's query is stored (the canonical task-query
// string, read by the same parser on save and on open), what a view says about
// itself in the menu, and when an opened view counts as changed. Pure.
import { groupLabel } from "./task-groups";
import { chipGroups, type FilterOptions } from "./task-filters";
import {
  hasFilters,
  parseTaskQuery,
  serialiseTaskQuery,
  taskQueryHref,
  type GroupBy,
  type RawQuery,
  type TaskQuery,
} from "./task-query";

export const SURFACES = ["TASKS", "DASHBOARD", "MY_WORK"] as const;
export type Surface = (typeof SURFACES)[number];

export const isSurface = (value: unknown): value is Surface =>
  SURFACES.some((surface) => surface === value);

/** The page each kind of view belongs to. */
export const SURFACE_PATH: Record<Surface, string> = {
  TASKS: "/tasks",
  DASHBOARD: "/dashboard",
  MY_WORK: "/home",
};

/** How the page's own name reads in a sentence ("on Tasks"). */
export const SURFACE_LABEL: Record<Surface, string> = {
  TASKS: "Tasks",
  DASHBOARD: "Dashboard",
  MY_WORK: "My Work",
};

/** Who may share a view with the team (S53): Admins and Managers. */
export const mayShareViews = (role: string): boolean =>
  role === "ADMIN" || role === "MANAGER";

export const NAME_MAX = 60;
/** Views one person may keep on one page. */
export const VIEWS_MAX = 50;
/** A longer query is not a view of ours. */
export const QUERY_MAX = 2000;

/** The name as it is kept: no outer spaces, runs of spaces made one. */
export const tidyName = (name: string): string =>
  name.replace(/\s+/g, " ").trim();

/** What two names are compared by: ignoring case and spaces. */
export const nameKeyOf = (name: string): string =>
  tidyName(name).toLowerCase();

export type NameCheck =
  | { ok: true; name: string }
  | { ok: false; error: "empty" | "too-long"; length: number };

export function checkName(input: unknown): NameCheck {
  const name = typeof input === "string" ? tidyName(input) : "";
  if (name === "") return { ok: false, error: "empty", length: 0 };
  // Counted in characters a person sees, not in UTF-16 units.
  const length = [...name].length;
  if (length > NAME_MAX) return { ok: false, error: "too-long", length };
  return { ok: true, name };
}

// ---- What a surface may ask for ----

/** My Work keeps its own base list: no Assignee filter, no grouping by person. */
export const MY_WORK_GROUPS: readonly (GroupBy | null)[] = [
  null,
  "client",
  "project",
  "status",
];

/**
 * The query a page can honour: My Work drops what its base list rules out (the
 * list is always the viewer's own tasks, so there is no assignee to pick).
 */
export function forSurface(surface: Surface, query: TaskQuery): TaskQuery {
  if (surface !== "MY_WORK") return query;
  return {
    ...query,
    assignees: [],
    group: query.group && MY_WORK_GROUPS.includes(query.group) ? query.group : null,
    view: "list",
    month: null,
  };
}

/**
 * The one form a view stores and a link carries: parsed, cleaned for the page,
 * first page, no marker of which view it came from, in canonical order.
 */
export function viewQueryOf(
  surface: Surface,
  raw: RawQuery | null | undefined,
): string {
  return serialiseTaskQuery(
    // The Calendar's month stays relative, like "This week" (S56).
    forSurface(surface, {
      ...parseTaskQuery(raw),
      page: 1,
      month: null,
      savedView: null,
    }),
  );
}

/** The same, for a stored string. */
export const parseViewQuery = (surface: Surface, text: string): TaskQuery =>
  forSurface(surface, parseTaskQuery(new URLSearchParams(text)));

/** A view needs something to save: a filter or a grouping. */
export const canSave = (query: TaskQuery): boolean =>
  hasFilters(query) || query.group !== null;

/**
 * The query a change of filters or grouping goes to: with nothing left to save
 * it also leaves the saved view (the address is then only a view's marker, which
 * would open that view again).
 */
export const keepView = (query: TaskQuery): TaskQuery =>
  canSave(query) ? query : { ...query, savedView: null };

/** Whether the address now still means what the saved view stored. */
export const sameAsView = (
  surface: Surface,
  query: TaskQuery,
  stored: string,
): boolean =>
  serialiseTaskQuery(
    forSurface(surface, { ...query, page: 1, month: null, savedView: null }),
  ) === stored;

/** Where opening a view goes: the page, its filters, and the marker. */
export function openHref(
  surface: Surface,
  view: { id: string; query: string },
): string {
  return taskQueryHref(SURFACE_PATH[surface], {
    ...parseViewQuery(surface, view.query),
    savedView: view.id,
  });
}

/**
 * What a view holds, in a line for the menu: "Client: Acme Retail, Northstar
 * Clinics. Due: Overdue. Grouped by Client". Values the viewer's options do not
 * hold are left out (the page shows them as "a filter you cannot use").
 */
export function describeView(
  query: TaskQuery,
  options: FilterOptions,
  now: Date,
  surface: Surface = "TASKS",
  dayWord = "Day",
): string {
  const parts = chipGroups(query, options, now).map(
    ({ label, chips }) => `${label}: ${chips.map((chip) => chip.label).join(", ")}`,
  );
  if (query.group) {
    parts.push(`Grouped by ${groupLabel(query.group)}`);
  } else if (surface === "MY_WORK") {
    parts.push(`Grouped by ${dayWord}`);
  }
  return parts.join(". ") || "No filters";
}

const LAYOUT = { list: "", kanban: " (Kanban)", calendar: " (Calendar)" } as const;

/** What a save keeps, line by line, for the Save view dialog. */
export function viewSummary(
  surface: Surface,
  query: TaskQuery,
  options: FilterOptions,
  now: Date,
): [label: string, value: string][] {
  const kept = forSurface(surface, query);
  const grouping =
    kept.group === null && surface === "MY_WORK" ? "Day" : groupLabel(kept.group);
  return [
    ["Page", `${SURFACE_LABEL[surface]}${LAYOUT[kept.view]}`],
    ["Filters", describeView({ ...kept, group: null }, options, now)],
    ["Grouping", grouping],
    // Not a choice yet: every list has this one order.
    ["Sort", "Due date, earliest first"],
  ];
}

/** Why a save, rename or update was refused, in the dialog's words. */
export type ViewFailure =
  | { error: "empty" }
  | { error: "too-long"; length: number }
  | { error: "taken"; name: string }
  | { error: "limit"; surface: Surface }
  | { error: "nothing" }
  | { error: "gone" };

export function failureText(failure: ViewFailure, surface: Surface): string {
  const page = SURFACE_LABEL[surface];
  switch (failure.error) {
    case "empty":
      return "Enter a name for this view.";
    case "too-long":
      return `Use ${NAME_MAX} characters or fewer. Yours is ${failure.length}.`;
    case "taken":
      return `You already have a view called "${failure.name}" on ${page}. Choose another name, or open that view and choose Update view.`;
    case "limit":
      return `You have ${VIEWS_MAX} views on ${page}. Delete one you no longer use before saving another.`;
    case "nothing":
      return "Set a filter or a grouping to save a view.";
    case "gone":
      return "That view is not available. It may have been deleted or is no longer shared.";
  }
}
