import type { Metadata } from "next";
import { AreaPage } from "../../_components/area-page";
import { Denied } from "../../_components/states";
import type { Viewer } from "@/server/auth/viewer";
import { failReadForTest } from "@/server/jobs/test-clock";
import { logFailure } from "@/server/log";
import { getModeNotice } from "@/server/work/template-setup";
import { getWorkspaceMode } from "@/server/work/workspace-mode";
import { ModeLoading } from "./loading-mode";
import { ModeView } from "./mode-view";

export const metadata: Metadata = {
  title: "Workspace mode - Open Task",
};

export default function ModePage({
  searchParams,
}: {
  searchParams: Promise<{ probe?: string }>;
}) {
  return (
    <AreaPage area="settings" fallback={<ModeLoading />}>
      {(viewer) => <Mode viewer={viewer} searchParams={searchParams} />}
    </AreaPage>
  );
}

async function Mode({
  viewer: { actor, workspaceName },
  searchParams,
}: {
  viewer: Viewer;
  searchParams: Promise<{ probe?: string }>;
}) {
  // Under the test flag only: lets a test see the failed read.
  failReadForTest((await searchParams).probe);
  const mode = await getWorkspaceMode(actor);
  if (!mode) return <Denied />;
  // The notice is extra: the switch still works if it cannot be read.
  let notice = null;
  try {
    notice = await getModeNotice(actor, workspaceName);
  } catch (error) {
    logFailure("mode-notice-read-failed", error);
  }
  return (
    <ModeView
      viewer={actor.membershipId}
      workspaceName={workspaceName}
      advanced={mode.advanced}
      kept={mode.kept}
      notice={notice}
    />
  );
}
