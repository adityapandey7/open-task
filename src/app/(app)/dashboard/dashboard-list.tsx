// The task list under the summary bar (S17 list, S47 mockup): the address says
// which tasks and which page, and every change is a link, so Back and reload
// keep it. An Admin or Manager also gets the bulk bar (S54) on the rows shown.
import Link from "next/link";
import { attentionOf, GROUP_TEXT } from "@/lib/attention-view";
import {
  dashboardHref,
  formatCount,
  PRESET_LABELS,
  presetEmpty,
} from "@/lib/dashboard";
import { groupLabel } from "@/lib/task-groups";
import { pageSummary } from "@/lib/task-list";
import {
  EMPTY_QUERY,
  hasFilters,
  type SummaryPreset,
  type TaskQuery,
} from "@/lib/task-query";
import { clearFilters, customEmpty, repeatEmpty } from "@/lib/task-filters";
import type { BulkOptions } from "@/server/work/bulk";
import type { DashboardList as Data } from "@/server/work/dashboard";
import { FilterBar } from "../_components/filter-bar";
import { FilterEmpty } from "../_components/filter-empty";
import { TaskTable } from "../tasks/task-table";
import { GroupBy } from "../_components/group-by";
import { GroupFailure } from "../_components/group-failure";
import { IgnoredNotice } from "../_components/ignored-notice";
import { withMarker, type OpenedView } from "../_components/saved-view-page";
import { SavedViews } from "../_components/saved-views";
import { ViewSwitch } from "../_components/view-switch";
import { BulkProvider } from "./bulk-provider";
import { SelectAllMobile } from "./bulk-select";

/** What an empty, unfiltered list says. */
function emptyText(manager: boolean, canCreate: boolean) {
  if (!manager) {
    return ["No tasks yet", "Create the first task and give it an owner."];
  }
  return canCreate
    ? ["No tasks yet", "Tasks for your assigned clients appear here."]
    : [
        "No tasks to show",
        "A workspace Admin needs to assign you to a client.",
      ];
}

function Turn({
  label,
  query,
  page,
  pages,
}: {
  label: string;
  query: TaskQuery;
  page: number;
  pages: number;
}) {
  if (page < 1 || page > pages) {
    return (
      <button
        className="btn btn-secondary btn-small"
        type="button"
        aria-disabled="true"
      >
        {label}
      </button>
    );
  }
  return (
    <Link
      className="btn btn-secondary btn-small"
      href={dashboardHref({ ...query, page })}
    >
      {label}
    </Link>
  );
}

export function DashboardList({
  data: {
    query: asked,
    list,
    everything,
    options,
    forcedEmpty,
    ignored,
    asOf,
    groupFailed,
  },
  viewerId,
  chosen,
  view,
  manager,
  canCreate,
  bulk,
}: {
  data: Data;
  viewerId: string;
  chosen: SummaryPreset | null;
  view: OpenedView;
  manager: boolean;
  canCreate: boolean;
  /** What the bulk bar offers; null if this viewer may not edit in bulk. */
  bulk: BulkOptions | null;
}) {
  const query = withMarker(asked, view);
  const filtered = hasFilters(query);
  // The preset chip is for what the bar below cannot show: counts and other filters.
  const outside = hasFilters(clearFilters(query));
  // A "View all" of the attention panel names its group.
  const group = chosen ? null : attentionOf(query);
  const label = chosen
    ? PRESET_LABELS[chosen]
    : group
      ? GROUP_TEXT[group].title
      : null;
  const title = label ?? (filtered ? "Filtered tasks" : "All tasks");
  // Clearing keeps how the list is sorted, nothing else.
  const clear = dashboardHref({ ...EMPTY_QUERY, order: query.order });
  const order = query.order;
  const arrow = order === "soonest" ? "↑" : "↓";
  const flip = dashboardHref({
    ...query,
    order: order === "soonest" ? "latest" : "soonest",
    page: 1,
  });
  const noun = list.total === 1 ? "task" : "tasks";
  // Rows can be chosen only when there are rows to choose.
  const selectable = bulk !== null && !groupFailed && list.total > 0;

  const body = (
    <>
      <div className="sechead">
        <h2 id="list-h">
          {title}
          {/* "All tasks, 0 tasks" would only repeat the empty message below. */}
          {(filtered || list.total > 0) && (
            <>
              {" "}
              <span className="count">
                {formatCount(list.total)} {noun}
              </span>
            </>
          )}
        </h2>
      </div>
      {groupFailed ? (
        <GroupFailure path="/dashboard" query={query} />
      ) : list.total === 0 ? (
        forcedEmpty ? (
          <FilterEmpty forced clearHref={clear} />
        ) : customEmpty("/dashboard", query, options) ||
          repeatEmpty("/dashboard", query, options) ? (
          <FilterEmpty
            forced={false}
            custom={customEmpty("/dashboard", query, options)}
            repeat={repeatEmpty("/dashboard", query, options)}
            clearHref={clear}
          />
        ) : filtered && query.group ? (
          <FilterEmpty
            forced={false}
            groupedBy={groupLabel(query.group).toLowerCase()}
            clearHref={dashboardHref({
              ...EMPTY_QUERY,
              order: query.order,
              group: query.group,
            })}
          />
        ) : filtered ? (
          <div className="empty wide">
            <h3>{chosen ? presetEmpty(chosen, manager)[0] : "No tasks match this filter"}</h3>
            <p>
              {chosen
                ? presetEmpty(chosen, manager)[1]
                : "Clear the filter to see every task you may see."}
            </p>
            <Link className="btn btn-secondary" href={clear}>
              Show all tasks
            </Link>
          </div>
        ) : (
          <div className="empty wide">
            <h3>{emptyText(manager, canCreate)[0]}</h3>
            <p>{emptyText(manager, canCreate)[1]}</p>
            {canCreate && (
              <Link className="btn btn-primary" href="/tasks/new">
                New task
              </Link>
            )}
          </div>
        )
      ) : (
        <>
          <div className="mobilesort">
            <Link className="btn btn-secondary" href={flip}>
              Due date: {order} first {arrow}
            </Link>
          </div>
          {selectable && <SelectAllMobile />}
          <div className="taskwrap">
            <TaskTable
              list={list}
              order={order}
              bulk={selectable}
              dueSort={
                <Link className="sortbtn" href={flip}>
                  Due date {arrow}
                </Link>
              }
            />
          </div>
          <nav className="pager" aria-label="Pages">
            <span role="status">{pageSummary(list, formatCount)}</span>
            <div>
              <Turn
                label="Previous"
                query={query}
                page={list.page - 1}
                pages={list.pages}
              />
              <Turn
                label="Next"
                query={query}
                page={list.page + 1}
                pages={list.pages}
              />
            </div>
          </nav>
        </>
      )}
    </>
  );

  return (
    <section aria-labelledby="list-h" className="dashlist">
      <IgnoredNotice ignored={ignored} query={query} options={options} />
      <ViewSwitch path="/dashboard" query={query} />
      <SavedViews
        surface="DASHBOARD"
        viewerId={viewerId}
        // Only an Admin or Manager opens the Dashboard, and both may share.
        mayShare
        query={query}
        options={options}
        asOf={asOf}
        opened={view.opened}
        unavailable={view.unavailable}
      >
        <GroupBy path="/dashboard" query={query} />
      </SavedViews>
      <FilterBar
        path="/dashboard"
        viewerId={viewerId}
        query={query}
        options={options}
        total={list.total}
        everything={everything}
        forcedEmpty={forcedEmpty}
        ignored={[]}
        asOf={asOf}
        groupTotal={list.grouping?.groups ?? null}
        failed={groupFailed}
      />
      {outside && (
        <div className="filterbar">
          <span className="fchip">
            {label ?? "Filtered"}
            <Link href={clear}>Clear filter</Link>
          </span>
          <p className="status-note">
            Showing {formatCount(list.total)} of {formatCount(everything)}{" "}
            {everything === 1 ? "task" : "tasks"}.
            {chosen && " The list matches the count above."}
            {group && " The list matches the count in the panel."}
          </p>
        </div>
      )}
      {selectable && bulk ? (
        <BulkProvider
          viewerId={viewerId}
          rows={list.rows.map(({ key, version, title: name, client }) => ({
            key,
            version,
            title: name,
            client,
          }))}
          identity={dashboardHref(query)}
          options={bulk}
        >
          {body}
        </BulkProvider>
      ) : (
        body
      )}
    </section>
  );
}
