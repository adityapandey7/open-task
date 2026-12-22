import type { Metadata } from "next";
import Link from "next/link";
import type { Viewer } from "@/server/auth/viewer";
import { requireViewer } from "@/server/auth/viewer";
import { ROLE_LABELS } from "@/server/policy/areas";
import { failReadForTest } from "@/server/jobs/test-clock";
import { openWorkspaceExport } from "@/server/work/workspace-export";
import { AreaPage } from "../../_components/area-page";
import { ExportPanel } from "./export-panel";
import { ExportLoading } from "./loading-export";

export const metadata: Metadata = {
  title: "Export workspace data - Open Task",
};

export default function ExportPage({
  searchParams,
}: {
  searchParams: Promise<{ probe?: string }>;
}) {
  return (
    <AreaPage area="settings" fallback={<ExportLoading />} denied={<ExportDenied />}>
      {(viewer) => <Export viewer={viewer} searchParams={searchParams} />}
    </AreaPage>
  );
}

async function Export({
  viewer: { actor, workspaceName },
  searchParams,
}: {
  viewer: Viewer;
  searchParams: Promise<{ probe?: string }>;
}) {
  // Under the test flag only: lets a test see the failed read.
  failReadForTest((await searchParams).probe);
  const read = await openWorkspaceExport(actor, workspaceName);
  if (read.status === "denied") return <ExportDenied />;
  return (
    <ExportPanel
      key={actor.membershipId}
      screen={actor.membershipId}
      initial={read.view}
    />
  );
}

/** Anyone who is not an Admin (mockup 9): why, and whom to ask. */
async function ExportDenied() {
  const { actor, workspaceName } = await requireViewer();
  return (
    <div className="xp">
      <section className="xp-denied" aria-labelledby="xp-denied-h">
        <h1 id="xp-denied-h">Only Admins can export workspace data</h1>
        <p>
          Your role is {ROLE_LABELS[actor.role]}. Ask an Admin of {workspaceName}{" "}
          if you need a copy of the workspace records.
        </p>
        <Link className="btn btn-primary" href="/home">
          Back to My Work
        </Link>
      </section>
    </div>
  );
}
