// Personal data requests (E11 S93 mockup states 1, 2 and 14): the audit list of
// access copies and erasures, newest first. Admin only.
import type { Metadata } from "next";
import Link from "next/link";
import { moment } from "@/lib/dates";
import type { Viewer } from "@/server/auth/viewer";
import { openDataRequests, type Phase } from "@/server/work/data-requests";
import { AreaPage } from "../../_components/area-page";
import { DataRequestsDenied } from "./denied";
import { DataRequestsLoading } from "./loading-data-requests";

export const metadata: Metadata = {
  title: "Personal data requests - Open Task",
};

export default function DataRequestsPage() {
  return (
    <AreaPage
      area="settings"
      fallback={<DataRequestsLoading />}
      denied={<DataRequestsDenied />}
    >
      {(viewer) => <Requests viewer={viewer} />}
    </AreaPage>
  );
}

const BADGE: Record<Phase, { text: string; tone: string }> = {
  preparing: { text: "Preparing", tone: "warn" },
  done: { text: "Done", tone: "" },
  failed: { text: "Failed", tone: "bad" },
  expired: { text: "Expired", tone: "plain" },
};

async function Requests({ viewer: { actor, workspaceName } }: { viewer: Viewer }) {
  const read = await openDataRequests(actor, workspaceName);
  if (read.status === "denied") return <DataRequestsDenied />;
  const { rows, preparing, failed } = read.view;
  const summary =
    rows.length === 0
      ? "No requests have been made."
      : `${rows.length} ${rows.length === 1 ? "request" : "requests"}.${
          preparing > 0 ? ` ${preparing} preparing${failed > 0 ? "," : "."}` : ""
        }${failed > 0 ? ` ${failed} failed.` : ""}`;
  return (
    <div className="xp dr">
      <p className="xp-crumb">
        <Link href="/settings">&larr; Settings</Link>
      </p>
      <h1>Personal data requests</h1>
      <p className="xp-lead">
        Fulfil a person&apos;s request to see, or to erase, the personal data{" "}
        {workspaceName} holds about them.
      </p>
      <section className="xp-card" aria-label="Requests">
        <div className="xp-head">
          <h2>Requests</h2>
          <Link className="btn btn-primary" href="/settings/data-requests/new">
            New request
          </Link>
        </div>
        {rows.length === 0 ? (
          <>
            <p className="dr-none">
              <strong>No requests yet.</strong>
            </p>
            <ul className="xp-inc dr-flat">
              <li>
                <strong>Access copy:</strong> a zip with everything the workspace
                holds about one person, available for 24 hours.
              </li>
              <li>
                <strong>Erasure:</strong> removes the person&apos;s name, email,
                phone and the text they wrote. Task history stays, showing
                &quot;Erased person&quot;. It cannot be undone.
              </li>
            </ul>
          </>
        ) : (
          <table className="dr-hist">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Request</th>
                <th scope="col">Run by</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <Link className="dr-row" href={`/settings/data-requests/${row.id}`}>
                      {row.person}
                    </Link>
                    <small>{row.detail}</small>
                  </td>
                  <td>
                    {row.kindText}
                    <small>{moment(new Date(row.at))}</small>
                  </td>
                  <td>{row.runBy}</td>
                  <td>
                    <span className={`xp-badge ${BADGE[row.phase].tone}`.trim()}>
                      {BADGE[row.phase].text}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="xp-status" role="status" aria-live="polite">
          {summary}
        </p>
      </section>
    </div>
  );
}
