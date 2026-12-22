// Start a personal data request (E11 S93 mockup states 3, 4, 5, 6, 11, 12 and 13).
import type { Metadata } from "next";
import type { Viewer } from "@/server/auth/viewer";
import { openStartRequest } from "@/server/work/data-requests";
import { AreaPage } from "../../../_components/area-page";
import { DataRequestsDenied } from "../denied";
import { DataRequestsLoading } from "../loading-data-requests";
import { NewRequest } from "./new-request";

export const metadata: Metadata = {
  title: "New personal data request - Open Task",
};

export default function NewRequestPage() {
  return (
    <AreaPage
      area="settings"
      fallback={
        <DataRequestsLoading
          title="New personal data request"
          back="Personal data requests"
          href="/settings/data-requests"
        />
      }
      denied={<DataRequestsDenied />}
    >
      {(viewer) => <Start viewer={viewer} />}
    </AreaPage>
  );
}

async function Start({ viewer: { actor, workspaceName } }: { viewer: Viewer }) {
  const read = await openStartRequest(actor, workspaceName);
  if (read.status === "denied") return <DataRequestsDenied />;
  return (
    <NewRequest
      key={actor.membershipId}
      screen={actor.membershipId}
      workspaceName={workspaceName}
      choices={read.view.choices}
    />
  );
}
