import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { withArticle } from "@/lib/invite";
import type { Viewer } from "@/server/auth/viewer";
import { AREAS, ROLE_LABELS } from "@/server/policy/areas";
import { getMyWork } from "@/server/work/my-work";
import { AreaPage } from "../_components/area-page";
import { PageNotice, PageNoticeProvider } from "../_components/page-notice";
import { Denied } from "../_components/states";
import { MyWorkLoading } from "./loading-work";
import { WorkSections } from "./work-sections";
import { WorkTable } from "./work-table";

export const metadata: Metadata = {
  title: `${AREAS.home.label} - Open Task`,
};

type Props = { searchParams: Promise<{ welcome?: string | string[] }> };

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
          <MyWork viewer={viewer} />
          <WorkSections actor={viewer.actor} />
        </>
      )}
    </AreaPage>
  );
}

async function MyWork({ viewer: { actor } }: { viewer: Viewer }) {
  const work = await getMyWork(actor, new Date());
  if (!work) return <Denied />;
  const { showClient, today, upcoming, horizon, choices } = work;
  const own = actor.role === "MEMBER" || actor.role === "GUEST";
  const nothing = today.length === 0 && upcoming.length === 0;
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
      </div>
      <PageNotice />
      {nothing ? (
        <div className="empty">
          <h2>Nothing due in the next 7 days</h2>
          <p>
            Tasks that are overdue, due today or due by {horizon} appear here.
          </p>
          <Link className="btn btn-secondary" href="/tasks">
            Go to all your tasks
          </Link>
        </div>
      ) : (
        <>
          <section className="wsec" aria-labelledby="today">
            <h2 id="today">
              Today
              {today.length > 0 && (
                <span className="count"> ({today.length})</span>
              )}
            </h2>
            {today.length > 0 ? (
              <WorkTable
                rows={today}
                showClient={showClient}
                caption="Tasks due today and overdue"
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
          </section>
        </>
      )}
    </div>
    </PageNoticeProvider>
  );
}
