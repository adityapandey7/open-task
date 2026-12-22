import type { Metadata } from "next";
import { Suspense } from "react";
import { dashboardHref, longToday, presetOf } from "@/lib/dashboard";
import { EMPTY_QUERY, parseTaskQuery, type RawQuery } from "@/lib/task-query";
import type { Viewer } from "@/server/auth/viewer";
import { AREAS } from "@/server/policy/areas";
import { logFailure } from "@/server/log";
import { shownMonth } from "@/lib/calendar";
import {
  getAttention,
  getDashboardBoard,
  getDashboardCalendar,
  getDashboardList,
  getDashboardSummary,
} from "@/server/work/dashboard";
import { getBulkOptions } from "@/server/work/bulk";
import { mayCreateTask } from "@/server/work/tasks";
import { AreaPage } from "../_components/area-page";
import { CalendarSkeleton } from "../_components/calendar-skeleton";
import { GroupLoading } from "../_components/group-loading";
import { resolveView, type OpenedView } from "../_components/saved-view-page";
import { Denied } from "../_components/states";
import { shownView } from "../_components/view-switch";
import { ViewToggle } from "../_components/view-toggle";
import { SectionBoundary } from "../home/section-boundary";
import { AttentionPanel } from "./attention-panel";
import { PanelBoundary } from "./attention-boundary";
import { DashboardBoard } from "./dashboard-board";
import { DashboardCalendar } from "./dashboard-calendar";
import { DashboardList } from "./dashboard-list";
import { ListFailure } from "./list-failure";
import {
  AttentionLoading,
  BoardLoading,
  DashboardLoading,
  SummaryLoading,
} from "./loading-dashboard";
import { SummaryBar } from "./summary-bar";

export const metadata: Metadata = {
  title: `${AREAS.dashboard.label} - Open Task`,
};

type Search = Promise<Exclude<RawQuery, URLSearchParams>>;

export default function DashboardPage({
  searchParams,
}: {
  searchParams: Search;
}) {
  return (
    <AreaPage area="dashboard" fallback={<DashboardLoading />}>
      {(viewer) => <Dashboard viewer={viewer} searchParams={searchParams} />}
    </AreaPage>
  );
}

async function Dashboard({
  viewer: { actor },
  searchParams,
}: {
  viewer: Viewer;
  searchParams: Search;
}) {
  const raw = await searchParams;
  const now = new Date();
  const query = parseTaskQuery(raw);
  const view = await resolveView(actor, "DASHBOARD", query);
  const chosen = presetOf(query);
  const admin = actor.role === "ADMIN";
  const board = shownView(query) === "kanban";
  const calendar = shownView(query) === "calendar";

  return (
    <div className="dash">
      <div className="phead">
        <div>
          <h1>{AREAS.dashboard.label}</h1>
          <p>
            {admin
              ? "Workspace health across all clients."
              : "Workspace health for your assigned clients."}{" "}
            {longToday(now)}.
          </p>
        </div>
        <ViewToggle current="dashboard" />
      </div>
      <SectionBoundary id="summary" title="Summary" what="the summary counts">
        <Suspense fallback={<SummaryLoading />}>
          <Summary actor={actor} now={now} chosen={chosen} />
        </Suspense>
      </SectionBoundary>
      <PanelBoundary>
        <Suspense fallback={<AttentionLoading />}>
          <Attention actor={actor} now={now} />
        </Suspense>
      </PanelBoundary>
      <SectionBoundary id="tasks" title="Tasks" what="the task list">
        <Suspense
          fallback={
            calendar || board ? (
              <>
                <p role="status">Loading tasks...</p>
                {calendar ? (
                  <CalendarSkeleton month={shownMonth(query, now)} />
                ) : (
                  <BoardLoading />
                )}
              </>
            ) : (
              <GroupLoading />
            )
          }
        >
          {calendar ? (
            <Calendar actor={actor} raw={raw} now={now} chosen={chosen} view={view} />
          ) : board ? (
            <Board actor={actor} raw={raw} now={now} chosen={chosen} view={view} />
          ) : (
            <List actor={actor} raw={raw} now={now} chosen={chosen} view={view} />
          )}
        </Suspense>
      </SectionBoundary>
    </div>
  );
}

async function Summary({
  actor,
  now,
  chosen,
}: {
  actor: Viewer["actor"];
  now: Date;
  chosen: ReturnType<typeof presetOf>;
}) {
  const counts = await getDashboardSummary(actor, now);
  if (!counts) return <Denied />;
  return <SummaryBar counts={counts} chosen={chosen} now={now} />;
}

async function Attention({
  actor,
  now,
}: {
  actor: Viewer["actor"];
  now: Date;
}) {
  const [panel, canCreate] = await Promise.all([
    getAttention(actor, now),
    mayCreateTask(actor),
  ]);
  if (!panel) return <Denied />;
  return <AttentionPanel panel={panel} canCreate={canCreate} />;
}

async function List({
  actor,
  raw,
  now,
  chosen,
  view,
}: {
  actor: Viewer["actor"];
  raw: RawQuery;
  now: Date;
  chosen: ReturnType<typeof presetOf>;
  view: OpenedView;
}) {
  const read = await Promise.all([
    getDashboardList(actor, raw, now),
    mayCreateTask(actor),
    getBulkOptions(actor),
  ]).catch((error: unknown) => {
    // Behind one of the counts the page says which tasks are missing; any
    // other list keeps the section's own message.
    if (!chosen) throw error;
    logFailure("dashboard-list-failed", error);
    return null;
  });
  if (!read) {
    const counts = await getDashboardSummary(actor, now).catch(() => null);
    return (
      <ListFailure
        chosen={chosen!}
        count={counts && counts[chosen!]}
        clearHref={dashboardHref({
          ...EMPTY_QUERY,
          order: parseTaskQuery(raw).order,
        })}
      />
    );
  }
  const [data, canCreate, bulk] = read;
  if (!data) return <Denied />;
  return (
    <DashboardList
      data={data}
      viewerId={actor.membershipId}
      chosen={chosen}
      view={view}
      manager={actor.role === "MANAGER"}
      canCreate={canCreate}
      bulk={bulk}
    />
  );
}

/** The Kanban view of the dashboard (S55); bulk edit stays with the list. */
async function Board({
  actor,
  raw,
  now,
  chosen,
  view,
}: {
  actor: Viewer["actor"];
  raw: RawQuery;
  now: Date;
  chosen: ReturnType<typeof presetOf>;
  view: OpenedView;
}) {
  const [data, canCreate] = await Promise.all([
    getDashboardBoard(actor, raw, now).catch((error: unknown) => {
      logFailure("board-failed", error);
      return "failed" as const;
    }),
    mayCreateTask(actor),
  ]);
  if (!data) return <Denied />;
  return (
    <DashboardBoard
      data={data}
      asked={parseTaskQuery(raw)}
      viewerId={actor.membershipId}
      chosen={chosen}
      view={view}
      manager={actor.role === "MANAGER"}
      canCreate={canCreate}
    />
  );
}

/** The Calendar view of the dashboard (S56); bulk edit stays with the list. */
async function Calendar({
  actor,
  raw,
  now,
  chosen,
  view,
}: {
  actor: Viewer["actor"];
  raw: RawQuery;
  now: Date;
  chosen: ReturnType<typeof presetOf>;
  view: OpenedView;
}) {
  const data = await getDashboardCalendar(actor, raw, now).catch(
    (error: unknown) => {
      logFailure("calendar-failed", error);
      return "failed" as const;
    },
  );
  if (!data) return <Denied />;
  return (
    <DashboardCalendar
      data={data}
      asked={parseTaskQuery(raw)}
      now={now}
      viewerId={actor.membershipId}
      chosen={chosen}
      view={view}
    />
  );
}
