import type { Metadata } from "next";
import Link from "next/link";
import type { Viewer } from "@/server/auth/viewer";
import { failReadForTest } from "@/server/jobs/test-clock";
import { openImportRun } from "@/server/work/import-run";
import { AreaPage } from "../../../_components/area-page";
import { ImportDenied } from "../import-denied";
import { ImportHeading } from "../loading-import";
import { ImportRun } from "./import-run";
import RunLoading from "./loading";

export const metadata: Metadata = {
  title: "Run import - Open Task",
};

type Search = { batch?: string; probe?: string };

export default function RunPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  return (
    <AreaPage
      area="import"
      fallback={<RunLoading />}
      denied={<ImportDenied />}
    >
      {(viewer) => <Run viewer={viewer} searchParams={searchParams} />}
    </AreaPage>
  );
}

async function Run({
  viewer: { actor, workspaceName },
  searchParams,
}: {
  viewer: Viewer;
  searchParams: Promise<Search>;
}) {
  const search = await searchParams;
  // Under the test flag only: lets a test see the failed read.
  failReadForTest(search.probe);
  const read = await openImportRun(actor, search.batch);
  if (read.status === "denied") return <ImportDenied />;
  if (read.status === "not-found") {
    return (
      <Gate
        title="There is no import to run"
        text="This import was not found. Upload a CSV or Excel file first, then match its columns."
        href="/settings/import"
        action="Upload a file"
      />
    );
  }
  if (read.status === "not-mapped") {
    return (
      <Gate
        title="This file has not been mapped yet"
        text={`${read.fileName} needs its columns matched to task fields before it can be imported.`}
        href={`/settings/import/map?batch=${encodeURIComponent(search.batch ?? "")}`}
        action="Map columns"
      />
    );
  }
  return (
    <ImportRun
      key={read.run.id}
      screen={actor.membershipId}
      admin={actor.role === "ADMIN"}
      workspace={workspaceName}
      initial={read.run}
    />
  );
}

/** No such import, or one that is not ready (mockup 1, lower frame). */
function Gate({
  title,
  text,
  href,
  action,
}: {
  title: string;
  text: string;
  href: string;
  action: string;
}) {
  return (
    <div className="imp">
      <ImportHeading title="Run import" />
      <section className="imp-gate" role="region" aria-labelledby="imp-gate-h">
        <h2 id="imp-gate-h">{title}</h2>
        <p>{text}</p>
        <Link className="btn btn-primary" href={href}>
          {action}
        </Link>
      </section>
    </div>
  );
}
