// The Kanban view of the dashboard's task list (S55 mockup): the same switcher,
// Views menu and filter bar as the list (no Group by, since columns are the
// grouping, and no bulk edit, which stays with the list), then the board.
import Link from "next/link";
import { attentionOf, GROUP_TEXT } from "@/lib/attention-view";
import { dashboardHref, formatCount, PRESET_LABELS } from "@/lib/dashboard";
import { boardQuery } from "@/lib/kanban";
import { clearFilters, customEmpty, repeatEmpty } from "@/lib/task-filters";
import {
  EMPTY_QUERY,
  hasFilters,
  serialiseTaskQuery,
  type SummaryPreset,
  type TaskQuery,
} from "@/lib/task-query";
import type { KanbanBoard as Data } from "@/server/work/kanban";
import { BoardFailure } from "../_components/board-failure";
import { FilterBar } from "../_components/filter-bar";
import { FilterEmpty } from "../_components/filter-empty";
import { withMarker, type OpenedView } from "../_components/saved-view-page";
import { SavedViews } from "../_components/saved-views";
import { ViewSwitch } from "../_components/view-switch";
import { KanbanBoard } from "../tasks/kanban-board";

/** What an empty, unfiltered board says (as the list does). */
function emptyText(manager: boolean, canCreate: boolean) {
  if (!manager) {
    return ["No tasks yet", "Create the first task and give it an owner."];
  }
  return canCreate
    ? ["No tasks yet", "Tasks for your assigned clients appear here."]
    : ["No tasks to show", "A workspace Admin needs to assign you to a client."];
}

export function DashboardBoard({
  data,
  asked,
  viewerId,
  chosen,
  view,
  manager,
  canCreate,
}: {
  /** The board, or "failed" when it could not be read. */
  data: Data | "failed";
  /** What the address asked for. */
  asked: TaskQuery;
  viewerId: string;
  chosen: SummaryPreset | null;
  view: OpenedView;
  manager: boolean;
  canCreate: boolean;
}) {
  if (data === "failed") {
    const query = boardQuery(withMarker(asked, view));
    return (
      <section aria-labelledby="list-h" className="dashlist">
        <ViewSwitch path="/dashboard" query={query} />
        <div className="sechead">
          <h2 id="list-h">Tasks</h2>
        </div>
        <BoardFailure path="/dashboard" query={query} />
      </section>
    );
  }
  const { columns, total, everything, options, forcedEmpty, ignored, asOf } =
    data;
  const query = boardQuery(withMarker(data.query, view));
  const filtered = hasFilters(query);
  const outside = hasFilters(clearFilters(query));
  const group = chosen ? null : attentionOf(query);
  const label = chosen
    ? PRESET_LABELS[chosen]
    : group
      ? GROUP_TEXT[group].title
      : null;
  const title = label ?? (filtered ? "Filtered tasks" : "All tasks");
  const clear = dashboardHref({ ...EMPTY_QUERY, view: "kanban" });
  const [emptyTitle, emptyHint] = emptyText(manager, canCreate);

  return (
    <section aria-labelledby="list-h" className="dashlist">
      <ViewSwitch path="/dashboard" query={query} />
      <SavedViews
        surface="DASHBOARD"
        viewerId={viewerId}
        mayShare
        query={query}
        asked={boardQuery(withMarker(asked, view))}
        options={options}
        asOf={asOf}
        opened={view.opened}
        unavailable={view.unavailable}
      >
        {null}
      </SavedViews>
      <FilterBar
        path="/dashboard"
        viewerId={viewerId}
        query={query}
        options={options}
        total={total}
        everything={everything}
        forcedEmpty={forcedEmpty}
        ignored={ignored}
        asOf={asOf}
      />
      {outside && (
        <div className="filterbar">
          <span className="fchip">
            {label ?? "Filtered"}
            <Link href={clear}>Clear filter</Link>
          </span>
          <p className="status-note">
            Showing {formatCount(total)} of {formatCount(everything)}{" "}
            {everything === 1 ? "task" : "tasks"}.
            {chosen && " The board matches the count above."}
            {group && " The board matches the count in the panel."}
          </p>
        </div>
      )}
      <div className="sechead">
        {/* No count here: the lines around the board already say it. */}
        <h2 id="list-h">{title}</h2>
      </div>
      {total > 0 ? (
        <KanbanBoard
          viewerId={viewerId}
          columns={columns}
          search={serialiseTaskQuery(query)}
          level={3}
        />
      ) : forcedEmpty || filtered ? (
        <FilterEmpty
          forced={forcedEmpty}
          custom={customEmpty("/dashboard", query, options)}
          repeat={repeatEmpty("/dashboard", query, options)}
          fromSharedView={view.opened !== null && !view.opened.mine}
          clearHref={clear}
        />
      ) : (
        <div className="empty wide">
          <h3>{emptyTitle}</h3>
          <p>{emptyHint}</p>
        </div>
      )}
    </section>
  );
}
