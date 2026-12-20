import type { Metadata } from "next";
import Link from "next/link";
import type { Viewer } from "@/server/auth/viewer";
import { failReadForTest } from "@/server/jobs/test-clock";
import { openImportMapping } from "@/server/work/import-mapping";
import { AreaPage } from "../../../_components/area-page";
import { ImportDenied } from "../import-denied";
import { ImportHeading } from "../loading-import";
import MapLoading from "./loading";
import { ImportMap } from "./import-map";

export const metadata: Metadata = {
  title: "Map columns - Open Task",
};

type Search = { batch?: string; probe?: string };

export default function MapPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  return (
    <AreaPage
      area="import"
      fallback={<MapLoading />}
      denied={<ImportDenied />}
    >
      {(viewer) => <Mapping viewer={viewer} searchParams={searchParams} />}
    </AreaPage>
  );
}

async function Mapping({
  viewer: { actor },
  searchParams,
}: {
  viewer: Viewer;
  searchParams: Promise<Search>;
}) {
  const search = await searchParams;
  // Under the test flag only: lets a test see the failed read.
  failReadForTest(search.probe);
  const read = await openImportMapping(actor, search.batch);
  if (read.status === "denied") return <ImportDenied />;
  if (read.status === "not-found") {
    return (
      <Gate
        title="There is no file to map"
        text="Upload a CSV or Excel file first, then come back to match its columns."
      />
    );
  }
  if (read.status === "stale") {
    return (
      <Gate
        title={
          read.batchStatus === "RUNNING"
            ? "This import is already running"
            : "This import is already finished"
        }
        text={`${read.fileName} cannot be mapped again. Upload the file again to start a new import.`}
      />
    );
  }
  return (
    <ImportMap
      key={read.screen.batch.id}
      screen={actor.membershipId}
      admin={actor.role === "ADMIN"}
      initial={read.screen}
    />
  );
}

/** No file, another workspace's file, or one already run (mockup 1, lower frame). */
function Gate({ title, text }: { title: string; text: string }) {
  return (
    <div className="imp">
      <ImportHeading title="Map columns and preview" />
      <section className="imp-gate" role="region" aria-labelledby="imp-gate-h">
        <h2 id="imp-gate-h">{title}</h2>
        <p>{text}</p>
        <Link className="btn btn-primary" href="/settings/import">
          Upload a file
        </Link>
      </section>
    </div>
  );
}
