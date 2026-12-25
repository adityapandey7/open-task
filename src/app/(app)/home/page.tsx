import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { withArticle } from "@/lib/invite";
import { forSurface, MY_WORK_GROUPS, mayShareViews } from "@/lib/saved-views";
import {
  EMPTY_QUERY,
  hasFilters,
  parseTaskQuery,
  taskQueryHref,
} from "@/lib/task-query";
import type { Viewer } from "@/server/auth/viewer";
import { AREAS, canOpen, ROLE_LABELS } from "@/server/policy/areas";
import { logFailure } from "@/server/log";
import { getMyWork } from "@/server/work/my-work";
import { showsTemplateHint } from "@/server/work/template-setup";
import { AreaPage } from "../_components/area-page";
import { FilterBar } from "../_components/filter-bar";
import { customEmpty, repeatEmpty } from "@/lib/task-filters";
import { FilterEmpty } from "../_components/filter-empty";
import { GroupBy } from "../_components/group-by";
import { PageNotice, PageNoticeProvider } from "../_components/page-notice";
import { resolveView, withMarker } from "../_components/saved-view-page";
import { SavedViews } from "../_components/saved-views";
import { Denied } from "../_components/states";
import { ViewToggle } from "../_components/view-toggle";
import { CutNote } from "./cut-note";
import { MyWorkLoading } from "./loading-work";
import { WorkSections } from "./work-sections";
import { WorkTable } from "./work-table";

export const metadata: Metadata = {
  title: `${AREAS.home.label} - Open Task`,
};

type Search = Promise<Record<string, string | string[] | undefined>>;
type Props = { searchParams: Search };

// Where accepting an invitation leads. It only repeats the viewer's own role.
async function Welcome({
  searchParams,
  workspaceName,
  role,
}: Props & { workspaceName: string; role: string }) {
  if ((await searchParams).welcome === undefined) return null;
  return (
    <div className="alert alert-info" role="status">
      <strong>Welcome to {workspaceName}.</strong> You joined as{" "}
      {withArticle(role)}.
    </div>
  );
}

export default function HomePage({ searchParams }: Props) {
  return (
    <AreaPage area="home" fallback={<MyWorkLoading />}>
      {(viewer) => (
        <>
          <Suspense>
            <Welcome
              searchParams={searchParams}
              workspaceName={viewer.workspaceName}
              role={ROLE_LABELS[viewer.actor.role]}
            />
          </Suspense>
          <MyWork viewer={viewer} searchParams={searchParams} />
          <WorkSections actor={viewer.actor} searchParams={searchParams} />
        </>
      )}
    </AreaPage>
  );
}

async function MyWork({
  viewer: { actor },
  searchParams,
}: {
  viewer: Viewer;
  searchParams: Search;
}) {
  const raw = await searchParams;
  const view = await resolveView(
    actor,
    "MY_WORK",
    forSurface("MY_WORK", parseTaskQuery(raw)),
  );
  const work = await getMyWork(actor, new Date(), undefined, raw);
  if (!work) return <Denied />;
  const { showClient, overdue, today, upcoming, horizon, choices, options, groups } =
    work;
  const query = withMarker(work.query, view);
  const own = actor.role === "MEMBER" || actor.role === "GUEST";
  const nothing = overdue.length === 0 && today.length === 0 && upcoming.length === 0;
  const filtered = hasFilters(query) || query.group !== null;
  // Mockup 13 of E09 S71: an Admin with no client yet is pointed at Templates.
  // The line is extra: if it cannot be decided, the usual empty state shows.
  let templateHint = false;
  if (nothing && !filtered) {
    try {
      templateHint = await showsTemplateHint(actor);
    } catch (error) {
      logFailure("template-hint-failed", error);
    }
  }
  const upcomingShown = upcoming.reduce((sum, day) => sum + day.rows.length, 0);
  const total = work.overdueTotal + work.todayTotal + work.upcomingTotal;
  const screen = actor.membershipId;
  return (
    <PageNoticeProvider>
    <div className="mw">
      <div className="phead">
        <div>
          <h1>{AREAS.home.label}</h1>
          <p>
            {own
              ? "Tasks assigned to you, due now and in the next 7 days."
              : "Your tasks due today, overdue, and in the next 7 days."}
          </p>
        </div>
        {canOpen(actor.role, "dashboard") && <ViewToggle current="home" />}
      </div>
      <PageNotice />
      {options && (
        <>
          <SavedViews
            surface="MY_WORK"
            viewerId={screen}
            mayShare={mayShareViews(actor.role)}
            asked={withMarker(forSurface("MY_WORK", parseTaskQuery(raw)), view)}
            query={query}
            options={options}
            asOf={work.asOf}
            opened={view.opened}
            unavailable={view.unavailable}
          >
            <GroupBy
              path="/home"
              query={query}
              choices={showClient ? MY_WORK_GROUPS : [null, "status"]}
              noneLabel="Day"
              noneNote="Today, then each day"
            />
          </SavedViews>
          <FilterBar
            path="/home"
            surface="MY_WORK"
            hidden={["assignees"]}
            viewerId={screen}
            query={query}
            options={options}
            total={total}
            everything={work.everything}
            forcedEmpty={work.forcedEmpty}
            ignored={work.ignored}
            asOf={work.asOf}
            groupTotal={groups?.length ?? null}
          />
        </>
      )}
      {nothing && filtered ? (
        <FilterEmpty
          forced={work.forcedEmpty}
          custom={options ? customEmpty("/home", query, options) : null}
          repeat={options ? repeatEmpty("/home", query, options) : null}
          fromSharedView={view.opened !== null && !view.opened.mine}
          clearHref={taskQueryHref("/home", EMPTY_QUERY)}
        />
      ) : nothing && templateHint ? (
        <div className="empty">
          <h2>Nothing to do yet</h2>
          <p>
            Create a client and a project to start adding tasks. Or start from
            a ready-made setup in{" "}
            <Link href="/settings/templates">Settings, Templates</Link>.
          </p>
          <Link className="btn btn-primary" href="/clients">
            Add a client
          </Link>
        </div>
      ) : nothing ? (
        <div className="empty">
          <h2>Nothing due in the next 7 days</h2>
          <p>
            Tasks that are overdue, due today or due by {horizon} appear here.
          </p>
          <Link className="btn btn-secondary" href="/tasks">
            Go to all your tasks
          </Link>
        </div>
      ) : groups ? (
        <section className="wsec" aria-labelledby="mw-groups">
          <h2 id="mw-groups">
            Tasks
            <span className="count"> ({total})</span>
          </h2>
          {groups.map((group) => (
            <div className="day" key={group.label}>
              <h3>
                {group.label}
                <span className="count"> ({group.rows.length})</span>
              </h3>
              <WorkTable
                rows={group.rows}
                showClient={showClient}
                caption={`Tasks in ${group.label}`}
                screen={screen}
                choices={choices}
              />
            </div>
          ))}
          <CutNote shown={overdue.length + today.length + upcomingShown} total={total} grouped />
        </section>
      ) : (
        <>
          {overdue.length > 0 && (
            <section className="wsec late-work" aria-labelledby="overdue">
              <h2 id="overdue">
                Overdue
                <span className="count"> ({work.overdueTotal})</span>
              </h2>
              <WorkTable
                rows={overdue}
                showClient={showClient}
                caption="Overdue tasks"
                screen={screen}
                choices={choices}
              />
              <CutNote shown={overdue.length} total={work.overdueTotal} />
            </section>
          )}
          <section className="wsec" aria-labelledby="today">
            <h2 id="today">
              Today
              {today.length > 0 && (
                <span className="count"> ({work.todayTotal})</span>
              )}
            </h2>
            {today.length > 0 ? (
              <WorkTable
                rows={today}
                showClient={showClient}
                caption="Tasks due today"
                screen={screen}
                choices={choices}
              />
            ) : (
              <div className="wempty">
                <p>
                  <strong>Nothing due today</strong>
                </p>
              </div>
            )}
            <CutNote shown={today.length} total={work.todayTotal} />
          </section>
          <section className="wsec" aria-labelledby="upcoming">
            <h2 id="upcoming">Upcoming</h2>
            {upcoming.length > 0 ? (
              upcoming.map((day) => (
                <div className="day" key={day.label}>
                  <h3>
                    {day.label}
                    <span className="count"> ({day.rows.length})</span>
                  </h3>
                  <WorkTable
                    rows={day.rows}
                    showClient={showClient}
                    caption={`Tasks due ${day.label}`}
                    screen={screen}
                    choices={choices}
                  />
                </div>
              ))
            ) : (
              <div className="wempty">
                <p>
                  <strong>Nothing due in the next 7 days</strong>
                </p>
              </div>
            )}
            <CutNote shown={upcomingShown} total={work.upcomingTotal} />
          </section>
        </>
      )}
    </div>
    </PageNoticeProvider>
  );
}
