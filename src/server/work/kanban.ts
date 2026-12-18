// The Kanban board (E06 S55): one column per workspace status, in workspace
// order, from the same permitted query as the list (the viewer's own scope is
// ANDed last). Heading totals come from one groupBy on that query; each column
// reads its first 50 cards, and "Show 50 more" reads the next ones of that
// column only. Moves go through setStatus, like every other status change. No
// Next.js imports.
import {
  COLUMN_PAGE,
  readSkip,
} from "../../lib/kanban";
import {
  EMPTY_QUERY,
  hasFilters,
  parseTaskQuery,
  type RawQuery,
  type TaskQuery,
} from "../../lib/task-query";
import { usableCustom, type FilterOptions } from "../../lib/task-filters";
import { localToday } from "../../lib/work-day";
import {
  forWorkspace,
  type ScopedData,
  type StatusRecord,
  type TaskFilter,
  type TaskLine,
} from "../data";
import { can, scopeFor } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";
import { workspaceStatuses } from "./statuses";
import {
  filterOptions,
  ignoredWithCustom,
  permittedFilter,
  taskQueryFilter,
  usableConditions,
} from "./task-query";
import { setStatus, type StatusOutcome } from "./task-status";
import { listRow, type TaskListRow } from "./tasks";

export interface KanbanCard extends TaskListRow {
  /** YYYY-MM-DD: where the card sits in a column. */
  dueIso: string | null;
  /** Due before today, and not Completed or Parked. */
  overdue: boolean;
  /** The viewer may change its status (the role table, as setStatus checks it). */
  movable: boolean;
}

export interface KanbanColumn {
  id: string;
  name: string;
  category: StatusRecord["category"];
  /** Every task of this status after the filters, not just the cards shown. */
  total: number;
  /** The first `COLUMN_PAGE`, due date then ID. */
  cards: KanbanCard[];
}

export interface KanbanBoard {
  /** What the address asked for, parsed. */
  query: TaskQuery;
  columns: KanbanColumn[];
  /** The tasks on the board: the sum of the column totals. */
  total: number;
  /** Every task the viewer may see, whatever the filters. */
  everything: number;
  options: FilterOptions;
  forcedEmpty: boolean;
  ignored: string[];
  asOf: string;
}

/**
 * Whether the viewer may move this card: the same role-table check setStatus
 * makes. A Manager's board holds only their clients' tasks (their list scope),
 * so every card on it is in an assigned client. setStatus checks again on the
 * locked task, so a stale answer here can only grey out or offer too much,
 * never let a move through.
 */
export function mayMoveCard(
  actor: Pick<WorkActor, "role" | "membershipId">,
  line: Pick<TaskLine, "ownerId" | "watching">,
): boolean {
  return can(actor, "task.editStatus", {
    inAssignedClient: actor.role === "MANAGER",
    isTaskOwner: line.ownerId === actor.membershipId,
    isWatcher: line.watching,
  });
}

const CLOSED = new Set<StatusRecord["category"]>(["DONE", "PARKED"]);

function cardOf(
  actor: WorkActor,
  line: TaskLine,
  today: Date,
): KanbanCard {
  return {
    ...listRow(line),
    dueIso: line.dueDate?.toISOString().slice(0, 10) ?? null,
    overdue:
      line.dueDate !== null &&
      line.dueDate.getTime() < today.getTime() &&
      !CLOSED.has(line.status.category),
    movable: mayMoveCard(actor, line),
  };
}

/** The viewer's permitted filter for an address, and its filter options. */
async function boardFilter(
  actor: WorkActor,
  query: TaskQuery,
  now: Date,
  data: ScopedData,
  db?: Db,
) {
  // A role with no staff list (a client user) gets no board.
  if (actor.role === "CLIENT" || scopeFor(actor.role, "task.view") === "none") {
    return null;
  }
  const options = await filterOptions(actor, db);
  if (!options) return null;
  const { conditions, forcedEmpty } = usableConditions(query, now, options);
  const filter = await permittedFilter(actor, conditions, data);
  return filter ? { filter, options, forcedEmpty } : null;
}

/** One column's cards from `skip` on. */
async function columnCards(
  actor: WorkActor,
  data: ScopedData,
  filter: TaskFilter,
  statusId: string,
  skip: number,
  today: Date,
): Promise<KanbanCard[]> {
  const lines = await data.tasks.page(
    { ...filter, inGroup: { by: "status", key: statusId } },
    {
      latestFirst: false,
      skip,
      take: COLUMN_PAGE,
      watcherId: filter.involving,
    },
  );
  return lines.map((line) => cardOf(actor, line, today));
}

/** The board for this address; null for a role with no task list. */
export async function kanbanBoard(
  actor: WorkActor,
  raw: RawQuery,
  now: Date,
  db?: Db,
): Promise<KanbanBoard | null> {
  const data = forWorkspace(actor, db);
  const query = parseTaskQuery(raw);
  const found = await boardFilter(actor, query, now, data, db);
  if (!found) return null;
  const { filter, options, forcedEmpty } = found;
  const today = localToday(now);
  const [statuses, counted, everything] = await Promise.all([
    workspaceStatuses(data),
    data.tasks.groupCounts(filter, "status"),
    hasFilters(query)
      ? taskQueryFilter(actor, EMPTY_QUERY, now, data).then((all) =>
          all ? data.tasks.count(all) : 0,
        )
      : null,
  ]);
  const totals = new Map(counted.map((group) => [group.key, group.count]));
  const columns = await Promise.all(
    statuses.map(async (status): Promise<KanbanColumn> => {
      const total = totals.get(status.id) ?? 0;
      return {
        id: status.id,
        name: status.name,
        category: status.category,
        total,
        cards:
          total === 0
            ? []
            : await columnCards(actor, data, filter, status.id, 0, today),
      };
    }),
  );
  const total = columns.reduce((sum, column) => sum + column.total, 0);
  return {
    query: usableCustom(query, options).query,
    columns,
    total,
    everything: everything ?? total,
    options,
    forcedEmpty,
    ignored: ignoredWithCustom(raw, query, options),
    asOf: now.toISOString(),
  };
}

/**
 * A card moved to another column: the same status change as the task page's
 * (role table, review rule, deliverable rule, version check), with no confirm
 * step for completing a parent (E08 S64). A parent with open subtasks stays
 * where it was and the answer lists them; the person opens the task to confirm.
 */
export async function moveCard(
  actor: WorkActor,
  key: unknown,
  statusId: unknown,
  version: unknown,
  db?: Db,
): Promise<StatusOutcome> {
  return setStatus(actor, key, statusId, version, db, {
    confirmOpenSubtasks: false,
  });
}

export type ColumnOutcome =
  /** No board for this role, or the status is not one of the workspace's. */
  | { status: "denied" }
  | { status: "ok"; total: number; cards: KanbanCard[] };

/**
 * "Show 50 more" of one column: the next cards of that status, for the same
 * address, from `skip` on, and the column's total as it is now.
 */
export async function kanbanColumn(
  actor: WorkActor,
  raw: RawQuery,
  statusId: unknown,
  skip: unknown,
  now: Date,
  db?: Db,
): Promise<ColumnOutcome> {
  const from = readSkip(skip);
  if (typeof statusId !== "string" || from === null) {
    return { status: "denied" };
  }
  const data = forWorkspace(actor, db);
  const found = await boardFilter(actor, parseTaskQuery(raw), now, data, db);
  if (!found) return { status: "denied" };
  const statuses = await workspaceStatuses(data);
  if (!statuses.some((status) => status.id === statusId)) {
    return { status: "denied" };
  }
  const inColumn = { ...found.filter, inGroup: { by: "status", key: statusId } } as const;
  const [total, cards] = await Promise.all([
    data.tasks.count(inColumn),
    columnCards(actor, data, found.filter, statusId, from, localToday(now)),
  ]);
  return { status: "ok", total, cards };
}
