// The workspace dashboard (E06 S47): the summary counts and the task list under
// them. Both are read through the same permitted query as every other
// dashboard surface, so a count and the list it opens always agree. No
// Next.js imports.
import { ATTENTION_TOP } from "../../lib/attention";
import {
  allClear,
  attentionRow,
  type AttentionGroup,
} from "../../lib/attention-view";
import type { SummaryCounts } from "../../lib/dashboard";
import {
  ATTENTION_RULES,
  attentionQuery,
  EMPTY_QUERY,
  presetQuery,
  SUMMARY_PRESETS,
  type AttentionRule,
  type RawQuery,
  type SummaryPreset,
} from "../../lib/task-query";
import { forWorkspace, type WorstOrder } from "../data";
import { scopeFor } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";
import { calendarMonth, type CalendarMonth } from "./calendar";
import { kanbanBoard, type KanbanBoard } from "./kanban";
import {
  filteredTasks,
  taskQueryFilter,
  type FilteredTasks,
} from "./task-query";

/** Whether this actor may open the dashboard at all. */
const mayView = (actor: WorkActor) =>
  actor.role !== "CLIENT" && scopeFor(actor.role, "dashboard.view") !== "none";

/**
 * The five counts of the summary bar, for the tasks the actor may see; null for
 * a role that may not open the dashboard. Each count is the total of the list
 * its card opens: both use `taskQueryFilter` on `presetQuery`.
 */
export async function getDashboardSummary(
  actor: WorkActor,
  now: Date,
  db?: Db,
): Promise<SummaryCounts | null> {
  if (!mayView(actor)) return null;
  const data = forWorkspace(actor, db);
  const counts = await Promise.all(
    SUMMARY_PRESETS.map(async (preset: SummaryPreset) => {
      const filter = await taskQueryFilter(actor, presetQuery(preset), now, data);
      return filter ? data.tasks.count(filter) : 0;
    }),
  );
  return Object.fromEntries(
    SUMMARY_PRESETS.map((preset, index) => [preset, counts[index]]),
  ) as SummaryCounts;
}

const WORST_FIRST: Record<AttentionRule, WorstOrder> = {
  overdue: "due",
  "in-review": "status-changed",
  "pending-approval": "approval-requested",
  "not-updated": "updated",
};

/** One group of the attention panel, or why it could not be read. */
export type GroupResult =
  | { rule: AttentionRule; ok: true; group: AttentionGroup }
  | { rule: AttentionRule; ok: false; error: unknown };

export interface AttentionPanel {
  /** In the panel's order; each group succeeds or fails on its own. */
  groups: GroupResult[];
  /**
   * Every task the actor may see, only when all four groups loaded and are
   * empty (to tell "all clear" from "no tasks yet"); otherwise null.
   */
  tasks: number | null;
}

/**
 * The four attention groups for the tasks the actor may see: each its full
 * count and its worst `ATTENTION_TOP` rows, read through the same permitted
 * query as the list that "View all" opens (`taskQueryFilter` on
 * `attentionQuery`). A group that cannot be read does not stop the others.
 * Null for a role that may not open the dashboard.
 */
export async function getAttention(
  actor: WorkActor,
  now: Date,
  db?: Db,
): Promise<AttentionPanel | null> {
  if (!mayView(actor)) return null;
  const data = forWorkspace(actor, db);
  const load = async (rule: AttentionRule): Promise<AttentionGroup> => {
    const filter = await taskQueryFilter(actor, attentionQuery(rule), now, data);
    if (!filter) return { rule, count: 0, rows: [] };
    const [count, lines] = await Promise.all([
      data.tasks.count(filter),
      data.tasks.worst(filter, WORST_FIRST[rule], ATTENTION_TOP),
    ]);
    return {
      rule,
      count,
      rows: lines.map((line) => attentionRow(rule, line, now)),
    };
  };
  const settled = await Promise.allSettled(ATTENTION_RULES.map(load));
  const groups = settled.map((result, index): GroupResult =>
    result.status === "fulfilled"
      ? { rule: ATTENTION_RULES[index], ok: true, group: result.value }
      : { rule: ATTENTION_RULES[index], ok: false, error: result.reason },
  );
  const loaded = groups.flatMap((result) => (result.ok ? [result.group] : []));
  let tasks: number | null = null;
  if (loaded.length === groups.length && allClear(loaded)) {
    const everything = await taskQueryFilter(actor, EMPTY_QUERY, now, data);
    tasks = everything ? await data.tasks.count(everything) : 0;
  }
  return { groups, tasks };
}

export type DashboardList = FilteredTasks;

/** One page of the dashboard's task list for this address; null if not allowed. */
export async function getDashboardList(
  actor: WorkActor,
  raw: RawQuery,
  now: Date,
  db?: Db,
): Promise<DashboardList | null> {
  if (!mayView(actor)) return null;
  return filteredTasks(actor, raw, now, db);
}

/** The dashboard's Kanban board (S55) for this address; null if not allowed. */
export async function getDashboardBoard(
  actor: WorkActor,
  raw: RawQuery,
  now: Date,
  db?: Db,
): Promise<KanbanBoard | null> {
  if (!mayView(actor)) return null;
  return kanbanBoard(actor, raw, now, db);
}

/** The dashboard's Calendar (S56) for this address; null if not allowed. */
export async function getDashboardCalendar(
  actor: WorkActor,
  raw: RawQuery,
  now: Date,
  db?: Db,
): Promise<CalendarMonth | null> {
  if (!mayView(actor)) return null;
  return calendarMonth(actor, raw, now, db);
}
