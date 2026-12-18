// The rule list (E08 S66 mockups 13, 14 and 15): Active and Stopped tabs, one row
// a rule. Admin sees every rule, a Manager their clients', a Member or Guest the
// clients they work on (read only). A client user has no such page.
import type { Metadata } from "next";
import Link from "next/link";
import { failReadForTest } from "@/server/jobs/test-clock";
import { logFailure } from "@/server/log";
import type { Viewer } from "@/server/auth/viewer";
import { getRuleList, type RuleRow } from "@/server/work/rule-pages";
import { AreaPage } from "../_components/area-page";
import { Denied } from "../_components/states";
import { RulesFailed, RulesLoading } from "./rules-states";

export const metadata: Metadata = {
  title: "Recurring - Open Task",
};

type Search = Promise<Record<string, string | string[] | undefined>>;

export default function RecurringPage({ searchParams }: { searchParams: Search }) {
  return (
    <AreaPage area="recurring" fallback={<RulesLoading />}>
      {(viewer) => <Rules viewer={viewer} searchParams={searchParams} />}
    </AreaPage>
  );
}

const Repeat = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M17 2l4 4-4 4" />
    <path d="M3 11V9a3 3 0 0 1 3-3h15" />
    <path d="M7 22l-4-4 4-4" />
    <path d="M21 13v2a3 3 0 0 1-3 3H3" />
  </svg>
);

async function Rules({
  viewer: { actor },
  searchParams,
}: {
  viewer: Viewer;
  searchParams: Search;
}) {
  const raw = await searchParams;
  const tab = Array.isArray(raw.tab) ? raw.tab[0] : raw.tab;
  let view: Awaited<ReturnType<typeof getRuleList>>;
  try {
    // Under the e2e flag only, a tab with this name fails the read.
    failReadForTest(tab);
    view = await getRuleList(actor, tab, new Date());
  } catch (error) {
    logFailure("rule-list-failed", error);
    return <RulesFailed />;
  }
  if (!view) return <Denied />;
  const total = view.counts.active + view.counts.stopped;

  return (
    <div className="rc">
      <div className="phead">
        <div>
          <h1>Recurring</h1>
          <p>Rules that create tasks on a schedule.</p>
        </div>
        {view.canCreate && (
          <Link className="btn btn-primary" href="/recurring/new">
            <Repeat />
            New rule
          </Link>
        )}
      </div>
      {total > 0 && (
        <nav className="rc-tabs" aria-label="Rule status">
          <Link
            className="rc-tab"
            href="/recurring"
            aria-current={view.tab === "active" ? "page" : undefined}
          >
            Active ({view.counts.active})
          </Link>
          <Link
            className="rc-tab"
            href="/recurring?tab=stopped"
            aria-current={view.tab === "stopped" ? "page" : undefined}
          >
            Stopped ({view.counts.stopped})
          </Link>
        </nav>
      )}
      {view.rows.length === 0 ? (
        <div className="empty rc-empty">
          {total === 0 ? (
            <>
              <h2>No recurring rules yet</h2>
              <p>
                {view.canCreate
                  ? "Open any task and choose Set up repeat. The rule creates new tasks on a schedule, with the same owner and checklist."
                  : "Ask an Admin or your client's Manager to set up a rule."}
              </p>
              {view.canCreate && (
                <Link className="btn btn-primary" href="/tasks">
                  Go to tasks
                </Link>
              )}
            </>
          ) : (
            <>
              <h2>{view.tab === "stopped" ? "No stopped rules" : "No active rules"}</h2>
              <p>
                {view.tab === "stopped"
                  ? "A rule you stop appears here. Its tasks stay in the Tasks list."
                  : "Every rule is stopped. Create a new rule, or open a stopped one and create a similar rule."}
              </p>
            </>
          )}
        </div>
      ) : (
        <ul className="rc-rules" aria-label={view.tab === "stopped" ? "Stopped rules" : "Active rules"}>
          <li className="rc-rule head" aria-hidden="true">
            <span>Rule</span>
            <span>Client</span>
            <span>Owner</span>
            <span>Next task</span>
            <span>Status</span>
          </li>
          {view.rows.map((row) => (
            <Row key={row.id} row={row} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Row({ row }: { row: RuleRow }) {
  return (
    <li className="rc-rule">
      <span className="t">
        <Link href={`/recurring/${row.id}`}>{row.title}</Link>
        <span className="s">
          {row.number} &middot; {row.schedule} &middot; {row.created} created
        </span>
      </span>
      <span>
        <span className="l">Client: </span>
        {row.client}
      </span>
      <span>
        <span className="l">Owner: </span>
        {row.owner}
        {row.ownerDeactivated && <> <span className="rc-badge warn">Deactivated</span></>}
      </span>
      <span>
        <span className="l">Next: </span>
        {row.next}
      </span>
      <span>
        {row.status === "needs-owner" ? (
          <span className="rc-badge warn">Needs owner</span>
        ) : row.status === "stopped" ? (
          <span className="rc-badge stopped">Stopped</span>
        ) : (
          <span className="rc-badge">Active</span>
        )}
      </span>
    </li>
  );
}
