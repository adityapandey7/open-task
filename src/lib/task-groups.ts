// Grouping a task list (E06 S51): the choices, how groups are ordered, which
// slice of which group a page holds, and the words around a heading. Pure; the
// counts come from the server, read through the viewer's permitted filter.
import type { GroupBy } from "./task-query";

export const GROUP_LABELS: Record<GroupBy, string> = {
  client: "Client",
  assignee: "Assignee",
  status: "Status",
  project: "Project",
};

/** The picker's choices, in order; null is "None". */
export const GROUP_CHOICES: readonly (GroupBy | null)[] = [
  null,
  "client",
  "assignee",
  "status",
  "project",
];

export const groupLabel = (group: GroupBy | null): string =>
  group ? GROUP_LABELS[group] : "None";

/** What a group with no key is called. */
const NO_KEY: Record<GroupBy, string> = {
  client: "No client",
  project: "No project",
  assignee: "Unassigned",
  status: "No status",
};

/** One group as the data layer counts it (after every filter). */
export interface GroupCount {
  /** The client, project, person or status id; null for "none of them". */
  key: string | null;
  /** A heading; empty for a null key (the words come from `groupName`). */
  name: string;
  /** Muted text after the name: a project's client. */
  sub: string | null;
  /** A status's place in the workflow; 0 for the rest. */
  position: number;
  count: number;
}

export const groupName = (by: GroupBy, group: GroupCount): string =>
  group.key === null ? NO_KEY[by] : group.name;

const compare = (a: string, b: string) =>
  a.localeCompare(b, "en", { sensitivity: "base", numeric: true }) ||
  (a < b ? -1 : a > b ? 1 : 0);

/**
 * The order the groups are listed in: names A to Z, with "none" last; statuses
 * in workflow order. Total, so a page boundary always falls the same way.
 */
export function orderGroups(
  by: GroupBy,
  groups: readonly GroupCount[],
): GroupCount[] {
  return [...groups].sort((a, b) => {
    if (by === "status") {
      return a.position - b.position || compare(a.key ?? "", b.key ?? "");
    }
    if ((a.key === null) !== (b.key === null)) return a.key === null ? 1 : -1;
    return (
      compare(a.name, b.name) ||
      compare(a.sub ?? "", b.sub ?? "") ||
      compare(a.key ?? "", b.key ?? "")
    );
  });
}

/** The part of one group a page holds. */
export interface GroupSlice {
  group: GroupCount;
  /** How many of its tasks come before this page. */
  before: number;
  /** How many of its tasks this page holds. */
  take: number;
}

/**
 * Rows `skip` to `skip + take` of the whole list, as slices of the groups in
 * their order. Groups are listed whole across pages: a group may start on one
 * page and end on the next.
 */
export function sliceGroups(
  ordered: readonly GroupCount[],
  skip: number,
  take: number,
): GroupSlice[] {
  const slices: GroupSlice[] = [];
  let start = 0;
  let left = take;
  for (const group of ordered) {
    const end = start + group.count;
    if (end > skip && left > 0) {
      const before = Math.max(0, skip - start);
      const here = Math.min(group.count - before, left);
      slices.push({ group, before, take: here });
      left -= here;
    }
    start = end;
    if (left <= 0) break;
  }
  return slices;
}

const noun = (count: number) => (count === 1 ? "task" : "tasks");

/** "31 tasks". */
export const groupCountText = (
  count: number,
  format: (count: number) => string = String,
): string => `${format(count)} ${noun(count)}`;

/**
 * The note after a count when the list has more than one page: how much of the
 * group is on this page. Nothing on a one-page list, where it would repeat the
 * count.
 */
export function pageNote(
  section: { count: number; shown: number },
  pages: number,
): string | null {
  if (pages <= 1) return null;
  return section.shown === section.count
    ? `all ${section.count} on this page`
    : `${section.shown} on this page`;
}

/** "10 tasks in 4 groups"; with filters, "4 of 10 tasks match, in 3 groups". */
export function groupSummary(
  total: number,
  groups: number,
  everything: number | null,
  format: (count: number) => string = String,
): string {
  const where = `in ${format(groups)} ${groups === 1 ? "group" : "groups"}`;
  return everything === null
    ? `${format(total)} ${noun(total)} ${where}`
    : `${format(total)} of ${format(everything)} ${everything === 1 ? "task" : "tasks"} match, ${where}`;
}

/** Which of the table's columns a grouping drops or renames. */
export function columnsFor(group: GroupBy | null) {
  return {
    /** The client / project column: "Project" under a client, gone under a project. */
    place:
      group === "project" ? null : group === "client" ? "Project" : "Client / project",
    /** "Owner", or "Assigned by" under an assignee. */
    person: group === "assignee" ? "Assigned by" : "Owner",
    status: group !== "status",
  } as const;
}
