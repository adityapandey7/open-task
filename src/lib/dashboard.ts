// The dashboard summary bar (S47): what each count is called, which count a
// query stands for, and how the numbers read. Pure.
import {
  presetQuery,
  SUMMARY_PRESETS,
  serialiseTaskQuery,
  type SummaryPreset,
  type TaskQuery,
} from "./task-query";
import { localToday, localWeekStart, WORKSPACE_TZ } from "./work-day";

export const PRESET_LABELS: Record<SummaryPreset, string> = {
  open: "Open",
  "due-today": "Due today",
  overdue: "Overdue",
  waiting: "Waiting for client approval",
  "completed-week": "Completed this week",
};

export type SummaryCounts = Record<SummaryPreset, number>;

/** The filters alone: page, order, group and view do not change which count is chosen. */
export const filtersOnly = (query: TaskQuery): string =>
  serialiseTaskQuery({
    ...query,
    page: 1,
    order: "soonest",
    group: null,
    view: "list",
    month: null,
    savedView: null,
  });

/** The count a query is exactly the click of, or null (a hand-made query). */
export function presetOf(query: TaskQuery): SummaryPreset | null {
  const text = filtersOnly(query);
  return (
    SUMMARY_PRESETS.find((preset) => filtersOnly(presetQuery(preset)) === text) ??
    null
  );
}

/** "12,408": thousands separators, so a large number never reads as a string of digits. */
export const formatCount = (count: number): string =>
  count.toLocaleString("en-US");

const shortDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  weekday: "short",
  day: "numeric",
  month: "short",
});

/** "Fri 11 Dec", for a workspace-local day in its stored midnight UTC form. */
export const dayLabel = (day: Date): string =>
  shortDate.format(day).replace(",", "");

/** What each card says under its number. */
export function cardNote(preset: SummaryPreset, now: Date): string {
  switch (preset) {
    case "open":
      return "Not completed or parked";
    case "due-today":
      return `Due ${dayLabel(localToday(now))}`;
    case "overdue":
      return "Due before today";
    case "waiting":
      return "Sent, no decision yet";
    case "completed-week":
      return `Since ${dayLabel(localWeekStart(now))}`;
  }
}

/** What the list says when the count that opened it is 0: a title and a reason. */
export function presetEmpty(
  preset: SummaryPreset,
  manager: boolean,
): [title: string, text: string] {
  const whose = manager ? "your clients' tasks" : "the workspace's tasks";
  const closed = "Completed and parked tasks are not counted.";
  switch (preset) {
    case "open":
      return ["No open tasks", `None of ${whose} are open. ${closed}`];
    case "due-today":
      return ["No tasks due today", `None of ${whose} are due today. ${closed}`];
    case "overdue":
      return ["No overdue tasks", `None of ${whose} are overdue. ${closed}`];
    case "waiting":
      return [
        "No tasks waiting for client approval",
        `None of ${whose} are with a client for a decision.`,
      ];
    case "completed-week":
      return [
        "No tasks completed this week",
        `None of ${whose} were completed since Monday.`,
      ];
  }
}

/** The tasks a count stands for, as in "We could not load the overdue tasks." */
export const PRESET_TASKS: Record<SummaryPreset, string> = {
  open: "the open tasks",
  "due-today": "the tasks due today",
  overdue: "the overdue tasks",
  waiting: "the tasks waiting for client approval",
  "completed-week": "the tasks completed this week",
};

/** "Friday 11 Dec 2026", the workspace's own day. */
export function longToday(now: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: WORKSPACE_TZ,
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
  })
    .format(now)
    .replace(",", "");
}

export const dashboardHref = (query: TaskQuery): string => {
  const text = serialiseTaskQuery(query);
  return text ? `/dashboard?${text}` : "/dashboard";
};

/** Kept so a card's address is the one the list reads back. */
export const presetHref = (preset: SummaryPreset): string =>
  dashboardHref(presetQuery(preset));
