// The portal's Home (S38 mockup): what the team has shared and what waits for
// the client, at a glance. Counts and lists come from getPortalHome, which only
// reads the viewer's own company's Shared tasks.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { cardCount, HOME_LIST, isCapped } from "@/lib/portal-home";
import { dueShort, isOverdue, pillClass } from "@/lib/portal";
import { localToday } from "@/lib/work-day";
import type { PortalViewer } from "@/server/auth/viewer";
import { logFailure } from "@/server/log";
import { getPortalHome } from "@/server/portal/read";
import type { PortalHome } from "@/server/portal/serialise";
import { PortalPage } from "../_components/portal-page";
import { HomeLoading } from "../_components/portal-states";
import { RetryButton } from "../_components/retry-button";

export const metadata: Metadata = {
  title: "Home - Open Task",
};

type Props = { searchParams: Promise<{ welcome?: string | string[] }> };

// Where accepting an invitation leads. It only repeats the viewer's own company.
async function Welcome({
  searchParams,
  workspaceName,
  companyName,
}: Props & { workspaceName: string; companyName: string }) {
  if ((await searchParams).welcome === undefined) return null;
  return (
    <div className="alert alert-info hbanner" role="status">
      <strong>Welcome to {workspaceName}.</strong> You joined as a client of{" "}
      {companyName}.
    </div>
  );
}

export default function PortalHomePage({ searchParams }: Props) {
  return (
    <PortalPage fallback={<HomeLoading />}>
      {(viewer) => (
        <>
          <Suspense>
            <Welcome
              searchParams={searchParams}
              workspaceName={viewer.workspaceName}
              companyName={viewer.companyName}
            />
          </Suspense>
          <h1>Home</h1>
          <p className="lead">
            Where your work with {viewer.workspaceName} stands.
          </p>
          <Summary viewer={viewer} />
        </>
      )}
    </PortalPage>
  );
}

function Card({
  href,
  count,
  label,
  sub,
  attention = false,
}: {
  href: string;
  count: number;
  label: string;
  sub: string;
  attention?: boolean;
}) {
  return (
    <li className={attention ? "attn" : undefined}>
      <Link href={href}>
        <span className="hnum">
          {cardCount(count)}
          {isCapped(count) && <span className="sr"> (more than 99)</span>}
        </span>
        <span className="hlbl">{label}</span>
        <span className="hsub">{sub}</span>
      </Link>
    </li>
  );
}

function Requests({ home }: { home: PortalHome }) {
  const today = localToday(new Date());
  const { awaiting } = home.counts;
  return (
    <section className="panel" aria-labelledby="ap-h">
      <div className="hhead">
        <h2 id="ap-h">Needs your approval</h2>
      </div>
      {home.requests.length === 0 ? (
        <p className="hnone">Nothing is waiting for your approval.</p>
      ) : (
        <ul className="hrows">
          {home.requests.map((request) => (
            <li key={request.key}>
              <Link className="hrow" href={`/portal/tasks/${request.key}`}>
                <span className="hrt">
                  <span className="tid">{request.key}</span> {request.title}
                </span>
                <span className="hmeta">
                  <span>
                    Version {request.version} sent {request.sentOn}
                  </span>
                  <span>
                    {request.dueDate === null ? (
                      "No due date"
                    ) : isOverdue(request.dueDate, "WAITING", today) ? (
                      <span className="flag">
                        Due {dueShort(request.dueDate)}, overdue
                      </span>
                    ) : (
                      `Due ${dueShort(request.dueDate)}`
                    )}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div className="hfoot">
        <Link href="/portal/approvals">
          {awaiting > HOME_LIST
            ? `See all ${cardCount(awaiting)} approvals`
            : "See all approvals"}
        </Link>
      </div>
    </section>
  );
}

function Recent({ home }: { home: PortalHome }) {
  return (
    <section className="panel" aria-labelledby="rc-h">
      <div className="hhead">
        <h2 id="rc-h">Recently shared</h2>
      </div>
      <ul className="hrows">
        {home.recent.map((task) => (
          <li key={task.key}>
            <Link className="hrow" href={`/portal/tasks/${task.key}`}>
              <span className="hrt">
                <span className="tid">{task.key}</span> {task.title}
              </span>
              <span className="hmeta">
                <span>{task.project ?? "General"}</span>
                <span>Shared {task.sharedOn}</span>
                <span className={pillClass(task.category)}>{task.status}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="hfoot">
        <Link href="/portal/projects">See all projects</Link>
      </div>
    </section>
  );
}

async function Summary({
  viewer: { actor },
}: {
  viewer: PortalViewer;
}) {
  const home = await getPortalHome(actor).catch((error) => {
    logFailure("portal-home-load-failed", error);
    return "failed" as const;
  });
  if (home === "failed" || home === null) {
    return (
      <div className="alert alert-danger" role="alert">
        <strong>We could not load your summary.</strong> Check your connection
        and try again.
        <div className="actions">
          <RetryButton />
        </div>
      </div>
    );
  }
  if (!home.shared) {
    return (
      <section className="empty homeempty" aria-label="Nothing shared yet">
        <h2>Nothing shared yet</h2>
        <p>
          When the team shares a task or asks for your approval, you will find
          it under Projects and Approvals.
        </p>
      </section>
    );
  }
  const { counts } = home;
  return (
    <>
      <ul className="hsum" aria-label="Summary of shared work">
        <Card
          href="/portal/projects"
          count={counts.inProgress}
          label="In progress"
          sub="Open work in progress"
        />
        <Card
          href="/portal/approvals"
          count={counts.awaiting}
          label="Awaiting your approval"
          sub="Waiting for your decision"
          attention={counts.awaiting > 0}
        />
        <Card
          href="/portal/projects"
          count={counts.completed}
          label="Completed this month"
          sub={`Since ${home.since}`}
        />
      </ul>
      <div className="hcols">
        <Requests home={home} />
        <Recent home={home} />
      </div>
    </>
  );
}
