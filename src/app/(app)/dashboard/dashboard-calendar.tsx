// The Calendar view of the dashboard's task list (S56 mockup): the same
// switcher, Views menu and filter bar as the list (no Group by and no bulk
// edit, which stay with the list), then the month.
import Link from "next/link";
import { attentionOf, GROUP_TEXT } from "@/lib/attention-view";
import { currentMonth, isoDay, shownMonth } from "@/lib/calendar";
import { dashboardHref, formatCount, PRESET_LABELS } from "@/lib/dashboard";
import { calendarQuery } from "@/lib/kanban";
import { clearFilters } from "@/lib/task-filters";
import {
  EMPTY_QUERY,
  hasFilters,
  type SummaryPreset,
  type TaskQuery,
} from "@/lib/task-query";
import { localToday } from "@/lib/work-day";
import type { CalendarMonth } from "@/server/work/calendar";
import { FilterBar } from "../_components/filter-bar";
import { withMarker, type OpenedView } from "../_components/saved-view-page";
import { SavedViews } from "../_components/saved-views";
import { ViewSwitch } from "../_components/view-switch";
import { CalendarView } from "../tasks/calendar-view";

export function DashboardCalendar({
  data,
  asked,
  now,
  viewerId,
  chosen,
  view,
}: {
  /** The month, or "failed" when it could not be read. */
  data: CalendarMonth | "failed";
  /** What the address asked for. */
  asked: TaskQuery;
  now: Date;
  viewerId: string;
  chosen: SummaryPreset | null;
  view: OpenedView;
}) {
  const shared = {
    viewerId,
    path: "/dashboard",
    current: currentMonth(now),
    level: 3 as const,
  };
  if (data === "failed") {
    const query = calendarQuery(withMarker(asked, view));
    return (
      <section aria-labelledby="list-h" className="dashlist">
        <ViewSwitch path="/dashboard" query={query} />
        <div className="sechead">
          <h2 id="list-h">Tasks</h2>
        </div>
        <CalendarView
          {...shared}
          query={query}
          month={shownMonth(query, now)}
          today={isoDay(localToday(now))}
          clearHref={dashboardHref({ ...EMPTY_QUERY, view: "calendar", month: query.month })}
          data={null}
        />
      </section>
    );
  }
  const { total, everything, options, forcedEmpty, ignored, asOf } = data;
  const query = calendarQuery(withMarker(data.query, view));
  const filtered = hasFilters(query);
  const outside = hasFilters(clearFilters(query));
  const group = chosen ? null : attentionOf(query);
  const label = chosen
    ? PRESET_LABELS[chosen]
    : group
      ? GROUP_TEXT[group].title
      : null;
  const title = label ?? (filtered ? "Filtered tasks" : "All tasks");
  const clear = dashboardHref({ ...EMPTY_QUERY, view: "calendar", month: query.month });

  return (
    <section aria-labelledby="list-h" className="dashlist">
      <ViewSwitch path="/dashboard" query={query} />
      <SavedViews
        surface="DASHBOARD"
        viewerId={viewerId}
        mayShare
        query={query}
        asked={calendarQuery(withMarker(asked, view))}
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
          </p>
        </div>
      )}
      <div className="sechead">
        <h2 id="list-h">
          {title}{" "}
          <span className="count">
            {formatCount(total)} {total === 1 ? "task" : "tasks"}
          </span>
        </h2>
      </div>
      <CalendarView
        {...shared}
        query={query}
        month={data.month}
        today={data.today}
        clearHref={clear}
        data={{
          days: data.days,
          inMonth: data.inMonth,
          noDue: data.noDue,
          selected: data.selected,
        }}
      />
    </section>
  );
}
