// The client's approvals inbox (S36 mockup): what their company has been asked
// to decide, and what was decided. /portal/approvals?tab=decided&id=...
import type { Metadata } from "next";
import Link from "next/link";
import { countLabel, parseTab, type InboxTab } from "@/lib/portal-approvals";
import type { PortalViewer } from "@/server/auth/viewer";
import { logFailure } from "@/server/log";
import { getPortalApproval, getPortalApprovals } from "@/server/portal/read";
import type { PortalApproval } from "@/server/portal/serialise";
import { PortalPage } from "../../_components/portal-page";
import { ApprovalsLoading } from "../../_components/portal-states";
import { RetryButton } from "../../_components/retry-button";
import { ApprovalDetail, ApprovalList } from "./inbox";

export const metadata: Metadata = {
  title: "Approvals - Open Task",
};

type Search = Promise<{ tab?: string | string[]; id?: string | string[] }>;

const first = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

export default function PortalApprovalsPage({
  searchParams,
}: {
  searchParams: Search;
}) {
  return (
    <PortalPage fallback={<ApprovalsLoading />}>
      {(viewer) => <Approvals viewer={viewer} searchParams={searchParams} />}
    </PortalPage>
  );
}

/** What became of a request the client opened that no longer waits. */
function Gone({ item }: { item: PortalApproval }) {
  const { key, decision } = item;
  const by = decision && (decision.you ? "You" : decision.by);
  const text =
    item.state === "approved"
      ? `${by} approved ${key} on ${decision?.at}. You can see it under Decided.`
      : item.state === "changes"
        ? `${by} requested changes on ${key} on ${decision?.at}. You can see it under Decided.`
        : item.state === "replaced"
          ? `A newer version of ${key} was sent, so version ${item.version} no longer waits. You can see it under Decided.`
          : `The team withdrew the request for ${key}. It is not under Decided.`;
  return (
    <div className="alert alert-info" role="status">
      <strong>This request is no longer waiting.</strong> Showing the latest.
      <p>{text}</p>
    </div>
  );
}

function Tabs({ tab, waiting }: { tab: InboxTab; waiting: number | null }) {
  return (
    <nav className="tabsnav" aria-label="Approvals views">
      <Link
        href="/portal/approvals"
        aria-current={tab === "waiting" ? "page" : undefined}
      >
        Waiting for you
        {waiting !== null && waiting > 0 && (
          <span className="badge warn">{countLabel(waiting)}</span>
        )}
      </Link>
      <Link
        href="/portal/approvals?tab=decided"
        aria-current={tab === "decided" ? "page" : undefined}
      >
        Decided
      </Link>
    </nav>
  );
}

async function Approvals({
  viewer: { actor, workspaceName, companyName },
  searchParams,
}: {
  viewer: PortalViewer;
  searchParams: Search;
}) {
  const query = await searchParams;
  const tab = parseTab(first(query.tab));
  const wanted = first(query.id);
  const inbox = await getPortalApprovals(actor, tab).catch((error) => {
    logFailure("portal-approvals-load-failed", error);
    return "failed" as const;
  });

  const heading = (
    <>
      <h1>Approvals</h1>
      <p className="lead">
        Versions your team has sent for your decision. Anyone at {companyName}{" "}
        can decide.
      </p>
    </>
  );
  if (inbox === "failed" || inbox === null) {
    return (
      <>
        {heading}
        <Tabs tab={tab} waiting={null} />
        <div className="alert alert-danger" role="alert">
          <strong>
            {tab === "waiting"
              ? "We could not load your approvals."
              : "We could not load decided requests."}
          </strong>
          <p>
            Check your connection and try again.
            {tab === "waiting" && " Nothing has been changed."}
          </p>
          <RetryButton />
        </div>
      </>
    );
  }

  const { items, waiting } = inbox;
  const chosen = items.find((item) => item.id === wanted);
  // A request opened a moment ago that someone has since decided or withdrawn.
  let notice: PortalApproval | null = null;
  if (tab === "waiting" && wanted && !chosen) {
    const gone = await getPortalApproval(actor, wanted).catch((error) => {
      logFailure("portal-approval-load-failed", error);
      return null;
    });
    if (gone && gone.state !== "waiting") notice = gone;
  }
  const selected = chosen ?? items[0] ?? null;

  return (
    <>
      {heading}
      <Tabs tab={tab} waiting={waiting} />
      {selected === null ? (
        <>
          {notice && <Gone item={notice} />}
          {tab === "waiting" ? (
            <section className="empty" aria-label="Nothing waiting">
              <h2>Nothing is waiting for your approval</h2>
              <p>
                When {workspaceName} sends something for you to review, it will
                appear here. Earlier decisions are under Decided.
              </p>
              <Link className="btn btn-secondary" href="/portal/approvals?tab=decided">
                See decided requests
              </Link>
            </section>
          ) : (
            <section className="empty" aria-label="Nothing decided">
              <h2>Nothing has been decided yet</h2>
              <p>
                Requests you and your colleagues approve or send back will be
                listed here.
              </p>
            </section>
          )}
        </>
      ) : (
        <div className={chosen || notice ? "inbox has-detail" : "inbox"}>
          <div className="listcol">
            <ApprovalList items={items} tab={tab} selected={selected.id} />
          </div>
          <div className="detailcol">
            <ApprovalDetail
              item={selected}
              tab={tab}
              workspaceName={workspaceName}
              notice={notice && <Gone item={notice} />}
            />
          </div>
        </div>
      )}
    </>
  );
}
