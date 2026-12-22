// One personal data request (E11 S93 mockup states 7 to 10).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { Viewer } from "@/server/auth/viewer";
import { openDataRequest } from "@/server/work/data-requests";
import { AreaPage } from "../../../_components/area-page";
import { DataRequestsDenied } from "../denied";
import { DataRequestsLoading } from "../loading-data-requests";
import { RequestPanel } from "./request-panel";

export const metadata: Metadata = {
  title: "Personal data request - Open Task",
};

type Params = Promise<{ id: string }>;

export default function RequestPage({ params }: { params: Params }) {
  return (
    <AreaPage
      area="settings"
      fallback={
        <DataRequestsLoading
          title="Personal data request"
          back="Personal data requests"
          href="/settings/data-requests"
        />
      }
      denied={<DataRequestsDenied />}
    >
      {(viewer) => <Request viewer={viewer} params={params} />}
    </AreaPage>
  );
}

async function Request({
  viewer: { actor },
  params,
}: {
  viewer: Viewer;
  params: Params;
}) {
  const { id } = await params;
  const read = await openDataRequest(actor, id);
  if (read.status === "denied") return <DataRequestsDenied />;
  if (read.status === "not-found") notFound();
  return (
    <RequestPanel
      // A new request id or viewer starts the panel afresh.
      key={`${actor.membershipId}:${read.view.id}`}
      screen={actor.membershipId}
      initial={read.view}
    />
  );
}
