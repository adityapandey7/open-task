import type { Metadata } from "next";
import type { Viewer } from "@/server/auth/viewer";
import { failReadForTest } from "@/server/jobs/test-clock";
import { getCaptureSettings } from "@/server/work/capture";
import { AreaPage } from "../../_components/area-page";
import { CaptureView } from "./capture-view";
import { CaptureDenied, CaptureLoading } from "./parts";

export const metadata: Metadata = {
  title: "Email capture - Open Task",
};

type Search = { probe?: string };

export default function EmailCapturePage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  // Admin only: "settings" is the area only an Admin may open.
  return (
    <AreaPage
      area="settings"
      fallback={<CaptureLoading />}
      denied={<CaptureDenied />}
    >
      {(viewer) => <Capture viewer={viewer} searchParams={searchParams} />}
    </AreaPage>
  );
}

async function Capture({
  viewer: { actor },
  searchParams,
}: {
  viewer: Viewer;
  searchParams: Promise<Search>;
}) {
  const search = await searchParams;
  // Under the test flag only: lets a test see the failed read.
  failReadForTest(search.probe);
  const read = await getCaptureSettings(actor);
  if (read.status === "denied") return <CaptureDenied />;
  return <CaptureView screen={actor.membershipId} settings={read.settings} />;
}
