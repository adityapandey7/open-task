// The shell around every client portal page (S30, S33 mockup). It shows only
// what a client user may open, but refusing is each page's job (PortalPage): a
// layout does not run again on client-side navigation.
import { Suspense, type ReactNode } from "react";
import { requirePortalViewer } from "@/server/auth/viewer";
import { logFailure } from "@/server/log";
import { getPortalApprovalCount } from "@/server/portal/read";
import { can } from "@/server/policy/permissions";
import { PortalShell } from "./_components/portal-shell";
import { PortalSkeleton } from "./_components/portal-states";

export default function PortalLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<PortalSkeleton />}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}

async function Shell({ children }: { children: ReactNode }) {
  const { actor, workspaceName, companyName } = await requirePortalViewer();
  // A failure here must not take the page down: the badge is just left out.
  const waiting = await getPortalApprovalCount(actor).catch((error) => {
    logFailure("portal-approval-count-failed", error);
    return 0;
  });
  return (
    <PortalShell
      workspaceName={workspaceName}
      companyName={companyName}
      name={actor.name}
      waiting={waiting ?? 0}
      // Policy decides, here on the server; the page checks again.
      showTeam={can(actor, "clientUser.invite", { ownCompany: true })}
    >
      {children}
    </PortalShell>
  );
}
