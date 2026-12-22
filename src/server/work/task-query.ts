// The server half of the task query (E06): the viewer's permitted scope ANDed
// with what the URL asked for. Every dashboard surface (list, summary,
// attention, groups, Kanban, Calendar) builds its filter here. No Next.js
// imports.
import { conditionOf } from "../../lib/custom-values";
import { localFullWeekdayDay } from "../../lib/dates";
import {
  APPROVAL_OPTIONS,
  customFilters,
  PRIORITY_OPTIONS,
  splitUnusable,
  usableCustom,
  type CustomFilterField,
  type FilterField,
  type FilterOptions,
} from "../../lib/task-filters";
import { advancedModeOn } from "../../lib/workspace-mode";
import {
  CUSTOM_IGNORED,
  EMPTY_QUERY,
  hasFilters,
  ignoredFilters,
  parseTaskQuery,
  resolveTaskQuery,
  type QueryConditions,
  type RawQuery,
  type TaskQuery,
} from "../../lib/task-query";
import { forWorkspace, type ScopedData, type TaskFilter } from "../data";
import { logFailure } from "../log";
import { scopeFor } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";
import { listClients } from "./clients";
import { listProjects } from "./projects";
import { workspaceStatuses } from "./statuses";
import { listFilter, taskPage, type TaskList } from "./tasks";

/**
 * The filter for this viewer and these conditions; null for a role with no
 * staff list. The viewer's own scope comes last, so nothing the user asks for
 * can replace it, and the plural user fields are combined under AND by the
 * data layer, so an id outside the scope simply matches no row.
 */
export async function permittedFilter(
  actor: WorkActor,
  conditions: QueryConditions,
  data: Pick<ScopedData, "clients">,
): Promise<TaskFilter | null> {
  const base = await listFilter(actor, data);
  if (!base) return null;
  return { ...conditions, ...base };
}

/**
 * How many of the viewer's tasks an email created, and how many of those still
 * need triage (E10 S82): the counts of the list's quick filters. Within the
 * viewer's own scope, whatever the other filters; null for a role with no list.
 */
export async function emailCounts(
  actor: WorkActor,
  db?: Db,
): Promise<{ email: number; triage: number; confirm: number } | null> {
  const data = forWorkspace(actor, db);
  const base = await listFilter(actor, data);
  if (!base) return null;
  // Only Admins and Managers decide a reported Done (E10 S86): nobody else gets the chip.
  const mayConfirm = actor.role === "ADMIN" || actor.role === "MANAGER";
  const [email, triage, confirm] = await Promise.all([
    data.tasks.count({ fromEmail: true, ...base }),
    data.tasks.count({ needsTriage: true, ...base }),
    mayConfirm ? data.tasks.count({ reportedDone: true, ...base }) : 0,
  ]);
  return { email, triage, confirm };
}

/** The same, for a parsed query as of `now`. */
export function taskQueryFilter(
  actor: WorkActor,
  query: TaskQuery,
  now: Date,
  data: Pick<ScopedData, "clients">,
): Promise<TaskFilter | null> {
  return permittedFilter(actor, resolveTaskQuery(query, now), data);
}

/**
 * What the filter bar may offer this viewer, and nothing else: the clients and
 * projects they may open, the people and statuses of their workspace. A value
 * outside these is "a filter you cannot use".
 */
export async function filterOptions(
  actor: WorkActor,
  db?: Db,
): Promise<FilterOptions | null> {
  // A role with no staff list is offered nothing, not even the names of people.
  if (actor.role === "CLIENT" || scopeFor(actor.role, "task.view") === "none") {
    return null;
  }
  const data = forWorkspace(actor, db);
  const base = (await listFilter(actor, data)) ?? {};
  const [clients, projects, people, involved, statuses, tags] =
    await Promise.all([
      listClients(actor, db),
      listProjects(actor, db),
      data.members.people(),
      // Only an Admin may list everyone (the People area); anyone else is offered
      // the people on the tasks they can see, and themselves.
      actor.role === "ADMIN" ? null : data.tasks.peopleOf(base),
      workspaceStatuses(data),
      // Only tags that a task the viewer can see carries: a tag of a client or
      // a colleague's task they may not see is not named here.
      data.tags.onTasksOf(base),
    ]);
  const known = involved
    ? new Set([...involved.owners, ...involved.assigners, actor.membershipId])
    : null;
  const custom = await customFilterFields(data);
  const staff = people
    .filter(
      (person) =>
        person.role !== "CLIENT" && (known === null || known.has(person.id)),
    )
    .map((person) => ({
      id: person.id,
      label: person.name ?? person.email,
      ...(person.deactivatedAt && { note: "Deactivated" }),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return {
    clients: (clients ?? []).map(({ id, name }) => ({ id, label: name })),
    projects: (projects ?? []).map(({ id, name, client }) => ({
      id,
      label: name,
      note: client.name,
    })),
    assignees: staff,
    assignedBy: staff,
    statuses: statuses.map(({ id, name }) => ({ id, label: name })),
    priorities: PRIORITY_OPTIONS,
    approvals: APPROVAL_OPTIONS,
    tags: tags.map(({ id, name }) => ({ id, label: name })),
    ...(custom && { custom }),
  };
}

/**
 * The custom fields the filter bar may offer (E08 S69): all of them in an
 * Advanced workspace (archived ones too, so a saved view can still name them),
 * with whether each holds a value; undefined in Simple mode. Staff only: a
 * client never gets here (the caller returned null for them).
 */
async function customFilterFields(
  data: Pick<ScopedData, "workspace" | "customFields" | "customValues">,
): Promise<CustomFilterField[] | undefined> {
  if (!advancedModeOn(await data.workspace.get())) return undefined;
  const fields = await data.customFields.list();
  if (fields.length === 0) return [];
  const usage = await data.customValues.usage();
  return fields.map((field) => ({
    id: field.id,
    name: field.name,
    type: field.type,
    archived: field.archivedAt !== null,
    ...(field.archivedAt && { archivedOn: localFullWeekdayDay(field.archivedAt) }),
    inUse: (usage.fields[field.id] ?? 0) > 0,
    options: field.options.map((option) => ({
      id: option.id,
      name: option.name,
      retired: option.retiredAt !== null,
      inUse: (usage.options[option.id] ?? 0) > 0,
    })),
  }));
}

/**
 * The address's own list of ignored filters plus the custom field filters that
 * did not fit (E08 S69): an unknown field, a value of the wrong kind, or all of
 * them in Simple mode.
 */
export function ignoredWithCustom(
  raw: RawQuery | null | undefined,
  query: TaskQuery,
  options: FilterOptions,
): string[] {
  const named = ignoredFilters(raw);
  if (usableCustom(query, options).dropped === 0 || named.includes(CUSTOM_IGNORED)) {
    return named;
  }
  return [...named, CUSTOM_IGNORED];
}

/** Plain conditions that match nothing, for a field left with no usable value. */
const NOTHING: Record<FilterField, keyof QueryConditions> = {
  clients: "inClients",
  projects: "inProjects",
  assignees: "inOwners",
  assignedBy: "inAssignedBy",
  statuses: "inStatuses",
  priorities: "inPriorities",
  approvals: "inApprovalStates",
  tags: "inTags",
};

/**
 * The permitted filter for a URL's query: values the viewer may not use are
 * dropped (a field left with none matches nothing), then the viewer's own scope
 * is ANDed on top as for every dashboard surface.
 */
async function scopedFilter(
  actor: WorkActor,
  query: TaskQuery,
  now: Date,
  data: Pick<ScopedData, "clients">,
  options: FilterOptions,
) {
  const { conditions, forcedEmpty } = usableConditions(query, now, options);
  return {
    filter: await permittedFilter(actor, conditions, data),
    forcedEmpty,
  };
}

/**
 * What a query asks for once the values the viewer may not use are taken out (a
 * field left with none matches nothing). Not yet scoped to the viewer: the
 * caller ANDs its own permitted filter on top (My Work does, per section).
 */
export function usableConditions(
  query: TaskQuery,
  now: Date,
  options: FilterOptions,
): { conditions: QueryConditions; forcedEmpty: boolean } {
  const { usable, emptied } = splitUnusable(query, options);
  const conditions: QueryConditions = resolveTaskQuery(usable, now);
  // Custom field filters that fit a field of this workspace (E08 S69); the
  // rest are dropped and the page says so.
  const custom = customFilters(usable, options).map(({ field, filter }) =>
    conditionOf(field.id, filter),
  );
  if (custom.length > 0) conditions.customFields = custom;
  for (const field of emptied) {
    (conditions as Record<string, unknown>)[NOTHING[field]] = [];
  }
  return { conditions, forcedEmpty: emptied.length > 0 };
}

export interface FilteredTasks {
  /** What the address asked for, parsed (unusable values included). */
  query: TaskQuery;
  list: TaskList;
  /** Every task the actor may see, whatever the filters. */
  everything: number;
  options: FilterOptions;
  /** A filter asked only for values the viewer may not use. */
  forcedEmpty: boolean;
  /** Filters of the address that held an unusable value and lost it. */
  ignored: string[];
  /** The instant the page was read at, so the bar words "this week" as it counted. */
  asOf: string;
  /** Grouped, and the headings or their rows could not be read: `list` is empty. */
  groupFailed: boolean;
}

/** One page of the viewer's tasks for this address; null for a role with no list. */
export async function filteredTasks(
  actor: WorkActor,
  raw: RawQuery,
  now: Date,
  db?: Db,
): Promise<FilteredTasks | null> {
  const data = forWorkspace(actor, db);
  const query = parseTaskQuery(raw);
  const options = await filterOptions(actor, db);
  if (!options) return null;
  const { filter, forcedEmpty } = await scopedFilter(
    actor,
    query,
    now,
    data,
    options,
  );
  if (!filter) return null;
  const asked = { page: query.page, order: query.order };
  let groupFailed = false;
  const [list, everything] = await Promise.all([
    taskPage(data, filter, asked, query.group, now).catch((error: unknown) => {
      // Headings that could not be counted never go beside rows: the page says
      // so and keeps the filters and the grouping set (S51).
      if (!query.group) throw error;
      logFailure("grouped-list-failed", error);
      groupFailed = true;
      return { asked, page: 1, pages: 1, total: 0, rows: [] } satisfies TaskList;
    }),
    hasFilters(query)
      ? taskQueryFilter(actor, EMPTY_QUERY, now, data).then((all) =>
          all ? data.tasks.count(all) : 0,
        )
      : null,
  ]);
  return {
    query: usableCustom(query, options).query,
    list,
    everything: everything ?? list.total,
    options,
    forcedEmpty,
    ignored: ignoredWithCustom(raw, query, options),
    asOf: now.toISOString(),
    groupFailed,
  };
}

/** How many tasks a query holds for this viewer (the sheet's "Show N tasks"). */
export async function countMatching(
  actor: WorkActor,
  raw: RawQuery,
  now: Date,
  db?: Db,
): Promise<number | null> {
  const data = forWorkspace(actor, db);
  const options = await filterOptions(actor, db);
  if (!options) return null;
  const { filter } = await scopedFilter(
    actor,
    parseTaskQuery(raw),
    now,
    data,
    options,
  );
  return filter ? data.tasks.count(filter) : null;
}

/** The same, straight from a URL's search params. */
export const taskFilterFromUrl = (
  actor: WorkActor,
  raw: RawQuery,
  now: Date,
  data: Pick<ScopedData, "clients">,
) => taskQueryFilter(actor, parseTaskQuery(raw), now, data);
