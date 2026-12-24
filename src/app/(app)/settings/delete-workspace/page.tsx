// Delete workspace (E11 S146): what happens and when, asking for it, and the date
// while it waits. Admin only.
import type { Metadata } from "next";
import Link from "next/link";
import { readWorkspaceDeletion } from "@/server/auth/workspace-deletion";
import { requireViewer, type Viewer } from "@/server/auth/viewer";
import { failReadForTest } from "@/server/jobs/test-clock";
import { ROLE_LABELS } from "@/server/policy/areas";
import { can } from "@/server/policy/permissions";
import { AreaPage } from "../../_components/area-page";
import { DeletionPanel } from "./deletion-panel";
import { DeletionLoading } from "./loading-deletion";

export const metadata: Metadata = {
  title: "Delete workspace - Open Task",
};

type SearchParams = Promise<{ probe?: string }>;

export default function DeleteWorkspacePage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <AreaPage area="settings" fallback={<DeletionLoading />} denied={<DeletionDenied />}>
      {(viewer) => <Deletion viewer={viewer} searchParams={searchParams} />}
    </AreaPage>
  );
}

async function Deletion({
  viewer: { actor, workspaceName },
  searchParams,
}: {
  viewer: Viewer;
  searchParams: SearchParams;
}) {
  if (!can(actor, "workspace.delete")) return <DeletionDenied />;
  // Under the test flag only: lets a test see the failed read.
  failReadForTest((await searchParams).probe);
  const { planned, team, clients } = await readWorkspaceDeletion(actor);
  return (
    <DeletionPanel
      key={actor.membershipId}
      screen={actor.membershipId}
      workspaceName={workspaceName}
      team={team}
      clients={clients}
      planned={planned}
    />
  );
}

/** Anyone who is not an Admin (mockup 8): why, and whom to ask. */
async function DeletionDenied() {
  const { actor, workspaceName } = await requireViewer();
  return (
    <div className="xp">
      <section className="xp-denied" aria-labelledby="dw-denied">
        <h1 id="dw-denied">Only Admins can delete the workspace</h1>
        <p>
          Your role is {ROLE_LABELS[actor.role]}. Ask an Admin of {workspaceName} if you
          have a question about this.
        </p>
        <Link className="btn btn-primary" href="/home">
          Back to My Work
        </Link>
      </section>
    </div>
  );
}
