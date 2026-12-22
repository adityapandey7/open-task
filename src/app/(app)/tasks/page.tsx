import type { Metadata } from "next";
import Link from "next/link";
import type { Viewer } from "@/server/auth/viewer";
import { currentMonth, isoDay, shownMonth } from "@/lib/calendar";
import { boardQuery, calendarQuery } from "@/lib/kanban";
import { localToday } from "@/lib/work-day";
import {
  EMPTY_QUERY,
  hasFilters,
  parseTaskQuery,
  serialiseTaskQuery,
  taskQueryHref,
} from "@/lib/task-query";
import { mayShareViews } from "@/lib/saved-views";
import { customEmpty, repeatEmpty } from "@/lib/task-filters";
import { groupLabel } from "@/lib/task-groups";
import { logFailure } from "@/server/log";
import { calendarMonth } from "@/server/work/calendar";
import { kanbanBoard } from "@/server/work/kanban";
import { getSplit } from "@/server/work/split";
import { mayExport } from "@/server/work/export";
import { emailCounts, filteredTasks } from "@/server/work/task-query";
import { mayCreateTask } from "@/server/work/tasks";
import { AreaPage } from "../_components/area-page";
import { BoardFailure } from "../_components/board-failure";
import { FilterBar } from "../_components/filter-bar";
import { FilterEmpty } from "../_components/filter-empty";
import { GroupBy } from "../_components/group-by";
import { GroupFailure } from "../_components/group-failure";
import { IgnoredNotice } from "../_components/ignored-notice";
import {
  resolveView,
  withMarker,
  type OpenedView,
} from "../_components/saved-view-page";
import { SavedViews } from "../_components/saved-views";
import { EXPORT_WHY_ID, ExportControl } from "../_components/export-control";
import { Denied } from "../_components/states";
import { shownView, ViewSwitch } from "../_components/view-switch";
import { CalendarView } from "./calendar-view";
import { CreatedBanner } from "./created-banner";
import { KanbanBoard } from "./kanban-board";
import { TasksLoading } from "./loading-tasks";
import { QuickFilters } from "./quick-filters";
import { TaskList } from "./task-list";

export const metadata: Metadata = {
  title: "Tasks - Open Task",
};

type Search = Promise<Record<string, string | string[] | undefined>>;

export default function TasksPage({ searchParams }: { searchParams: Search }) {
  return (
    <AreaPage area="tasks" fallback={<TasksLoading />}>
      {(viewer) => <Tasks viewer={viewer} searchParams={searchParams} />}
    </AreaPage>
  );
}

const SUBTITLES = {
  ADMIN: "All tasks in the workspace.",
  MANAGER: "Tasks for your assigned clients.",
  MEMBER: "Tasks assigned to you.",
  GUEST: "Tasks assigned to you.",
} as const;

/** What an empty list says. */
function emptyText(role: keyof typeof SUBTITLES, canCreate: boolean) {
  switch (role) {
    case "ADMIN":
      return ["No tasks yet", "Create the first task and give it an owner."];
    case "MANAGER":
      // A Manager who cannot create is one with no client.
      return canCreate
        ? ["No tasks yet", "Tasks for your assigned clients appear here."]
        : [
            "No tasks to show",
            "A workspace Admin needs to assign you to a client.",
          ];
    case "MEMBER":
      return [
        "No tasks assigned to you",
        "Create one for yourself, or wait to be assigned.",
      ];
    case "GUEST":
      return [
        "No tasks assigned to you",
        "Tasks appear here when your team assigns them to you.",
      ];
  }
}

async function Tasks({
  viewer: { actor },
  searchParams,
}: {
  viewer: Viewer;
  searchParams: Search;
}) {
  const raw = await searchParams;
  const view = await resolveView(actor, "TASKS", parseTaskQuery(raw));
  if (shownView(parseTaskQuery(raw)) === "kanban") {
    return <TasksBoard actor={actor} raw={raw} view={view} />;
  }
  if (shownView(parseTaskQuery(raw)) === "calendar") {
    return <TasksCalendar actor={actor} raw={raw} view={view} />;
  }
  const [found, canCreate, split, counts] = await Promise.all([
    filteredTasks(actor, raw, new Date()),
    mayCreateTask(actor),
    getSplit(actor, raw.split),
    // A failure here only leaves the quick filters out.
    emailCounts(actor).catch((error: unknown) => {
      logFailure("email-counts-failed", error);
      return null;
    }),
  ]);
  // A client user never gets here: the shell sends them to their portal.
  if (!found || actor.role === "CLIENT") return <Denied />;
  const {
    list,
    options,
    everything,
    forcedEmpty,
    ignored,
    asOf,
    groupFailed,
  } = found;
  const query = withMarker(found.query, view);
  const [title, text] = emptyText(actor.role, canCreate);
  const filtered = hasFilters(query) || query.group !== null;
  const canExport = mayExport(actor);
  const bar = (
    <>
      <IgnoredNotice ignored={ignored} query={query} options={options} />
      {counts && <QuickFilters path="/tasks" query={query} counts={counts} />}
      <ViewSwitch path="/tasks" query={query} />
      <SavedViews
        surface="TASKS"
        viewerId={actor.membershipId}
        mayShare={mayShareViews(actor.role)}
        query={query}
        asked={withMarker(parseTaskQuery(raw), view)}
        options={options}
        asOf={asOf}
        opened={view.opened}
        unavailable={view.unavailable}
      >
        <GroupBy path="/tasks" query={query} />
      </SavedViews>
      <FilterBar
        path="/tasks"
        viewerId={actor.membershipId}
        query={query}
        options={options}
        total={list.total}
        everything={everything}
        forcedEmpty={forcedEmpty}
        ignored={[]}
        asOf={asOf}
        groupTotal={list.grouping?.groups ?? null}
        failed={groupFailed}
        plain
      />
    </>
  );

  if (groupFailed) {
    return (
      <>
        <div className="phead">
          <div>
            <h1>Tasks</h1>
            <p>{SUBTITLES[actor.role]}</p>
          </div>
          {canCreate && (
            <Link className="btn btn-primary" href="/tasks/new">
              New task
            </Link>
          )}
        </div>
        {bar}
        <GroupFailure path="/tasks" query={query} />
      </>
    );
  }

  return (
    <>
      {split && <CreatedBanner tasks={split} />}
      <TaskList
        viewerId={actor.membershipId}
        initial={list}
        query={query}
        subtitle={SUBTITLES[actor.role]}
        canCreate={canCreate}
        canExport={canExport}
        bar={bar}
        empty={
          <>
            <div className="phead">
              <div>
                <h1>Tasks</h1>
                {filtered && <p>{SUBTITLES[actor.role]}</p>}
              </div>
              {filtered && (canExport || canCreate) && (
                <div className="exp-actions">
                  {canExport && <ExportControl query="" total={0} />}
                  {canCreate && (
                    <Link className="btn btn-primary" href="/tasks/new">
                      New task
                    </Link>
                  )}
                </div>
              )}
            </div>
            {filtered ? (
              <>
                {bar}
                {canExport && (
                  <p id={EXPORT_WHY_ID} className="exp-hint">
                    Export is unavailable: no tasks match these filters.
                  </p>
                )}
                {query.email === "confirm" && !forcedEmpty ? (
                  <div className="empty wide">
                    <h3>Nothing is waiting for confirmation</h3>
                    <p>
                      When someone replies &quot;Done&quot; to a notification email, the task
                      shows here until an Admin or the client&apos;s Manager confirms or
                      dismisses it.
                    </p>
                  </div>
                ) : (
                <FilterEmpty
                  forced={forcedEmpty}
                  custom={customEmpty("/tasks", query, options)}
                  repeat={repeatEmpty("/tasks", query, options)}
                  fromSharedView={view.opened !== null && !view.opened.mine}
                  groupedBy={
                    hasFilters(query) && query.group
                      ? groupLabel(query.group).toLowerCase()
                      : null
                  }
                  clearHref={taskQueryHref("/tasks", {
                    ...EMPTY_QUERY,
                    order: query.order,
                    group: query.group,
                  })}
                />
                )}
              </>
            ) : (
              <div className="empty wide">
                <h2>{title}</h2>
                <p>{text}</p>
                {canCreate && (
                  <Link className="btn btn-primary" href="/tasks/new">
                    New task
                  </Link>
                )}
              </div>
            )}
          </>
        }
      />
    </>
  );
}

/** The Kanban view of /tasks (S55): same filters, same permitted query. */
async function TasksBoard({
  actor,
  raw,
  view,
}: {
  actor: Viewer["actor"];
  raw: Awaited<Search>;
  view: OpenedView;
}) {
  const [found, canCreate] = await Promise.all([
    kanbanBoard(actor, raw, new Date()).catch((error: unknown) => {
      logFailure("board-failed", error);
      return "failed" as const;
    }),
    mayCreateTask(actor),
  ]);
  if (!found || actor.role === "CLIENT") return <Denied />;
  const asked = boardQuery(withMarker(parseTaskQuery(raw), view));
  const head = (
    <div className="phead">
      <div>
        <h1>Tasks</h1>
        <p>{SUBTITLES[actor.role]}</p>
      </div>
      {canCreate && (
        <Link className="btn btn-primary" href="/tasks/new">
          New task
        </Link>
      )}
    </div>
  );
  if (found === "failed") {
    return (
      <>
        {head}
        <ViewSwitch path="/tasks" query={asked} />
        <BoardFailure path="/tasks" query={asked} />
      </>
    );
  }
  const { columns, total, options, everything, forcedEmpty, ignored, asOf } =
    found;
  const query = boardQuery(withMarker(found.query, view));
  const [title, text] = emptyText(actor.role, canCreate);
  return (
    <>
      {head}
      <ViewSwitch path="/tasks" query={query} />
      <SavedViews
        surface="TASKS"
        viewerId={actor.membershipId}
        mayShare={mayShareViews(actor.role)}
        query={query}
        asked={asked}
        options={options}
        asOf={asOf}
        opened={view.opened}
        unavailable={view.unavailable}
      >
        {null}
      </SavedViews>
      <FilterBar
        path="/tasks"
        viewerId={actor.membershipId}
        query={query}
        options={options}
        total={total}
        everything={everything}
        forcedEmpty={forcedEmpty}
        ignored={ignored}
        asOf={asOf}
      />
      {total > 0 ? (
        <KanbanBoard
          viewerId={actor.membershipId}
          columns={columns}
          search={serialiseTaskQuery(query)}
        />
      ) : hasFilters(query) ? (
        <FilterEmpty
          forced={forcedEmpty}
          custom={customEmpty("/tasks", query, options)}
          repeat={repeatEmpty("/tasks", query, options)}
          fromSharedView={view.opened !== null && !view.opened.mine}
          clearHref={taskQueryHref("/tasks", { ...EMPTY_QUERY, view: "kanban" })}
        />
      ) : (
        <div className="empty wide">
          <h2>{title}</h2>
          <p>{text}</p>
          {canCreate && (
            <Link className="btn btn-primary" href="/tasks/new">
              New task
            </Link>
          )}
        </div>
      )}
    </>
  );
}

/** The Calendar view of /tasks (S56): same filters, same permitted query. */
async function TasksCalendar({
  actor,
  raw,
  view,
}: {
  actor: Viewer["actor"];
  raw: Awaited<Search>;
  view: OpenedView;
}) {
  const now = new Date();
  const [found, canCreate] = await Promise.all([
    calendarMonth(actor, raw, now).catch((error: unknown) => {
      logFailure("calendar-failed", error);
      return "failed" as const;
    }),
    mayCreateTask(actor),
  ]);
  if (!found || actor.role === "CLIENT") return <Denied />;
  const asked = calendarQuery(withMarker(parseTaskQuery(raw), view));
  const head = (
    <div className="phead">
      <div>
        <h1>Tasks</h1>
        <p>{SUBTITLES[actor.role]}</p>
      </div>
      {canCreate && (
        <Link className="btn btn-primary" href="/tasks/new">
          New task
        </Link>
      )}
    </div>
  );
  const shared = {
    viewerId: actor.membershipId,
    path: "/tasks",
    today: isoDay(localToday(now)),
    current: currentMonth(now),
    clearHref: taskQueryHref("/tasks", {
      ...EMPTY_QUERY,
      view: "calendar",
      month: asked.month,
    }),
  };
  if (found === "failed") {
    return (
      <>
        {head}
        <ViewSwitch path="/tasks" query={asked} />
        <CalendarView
          {...shared}
          query={asked}
          month={shownMonth(asked, now)}
          data={null}
        />
      </>
    );
  }
  const { options, total, everything, forcedEmpty, ignored, asOf } = found;
  const query = calendarQuery(withMarker(found.query, view));
  return (
    <>
      {head}
      <ViewSwitch path="/tasks" query={query} />
      <SavedViews
        surface="TASKS"
        viewerId={actor.membershipId}
        mayShare={mayShareViews(actor.role)}
        query={query}
        asked={asked}
        options={options}
        asOf={asOf}
        opened={view.opened}
        unavailable={view.unavailable}
      >
        {null}
      </SavedViews>
      <FilterBar
        path="/tasks"
        viewerId={actor.membershipId}
        query={query}
        options={options}
        total={total}
        everything={everything}
        forcedEmpty={forcedEmpty}
        ignored={ignored}
        asOf={asOf}
      />
      <CalendarView
        {...shared}
        query={query}
        month={found.month}
        today={found.today}
        data={{
          days: found.days,
          inMonth: found.inMonth,
          noDue: found.noDue,
          selected: found.selected,
        }}
      />
    </>
  );
}
