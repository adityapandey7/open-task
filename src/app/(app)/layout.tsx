// The shell around every signed-in page (S10). It shows only what the viewer may
// open, but refusing is each page's job (AreaPage): a layout does not run again
// on client-side navigation.
import { Suspense, type ReactNode } from "react";
import { requireViewer } from "@/server/auth/viewer";
import { readPlannedDeletion } from "@/server/auth/workspace-deletion";
import { navigationFor, ROLE_LABELS } from "@/server/policy/areas";
import { logFailure } from "@/server/log";
import { can, scopeFor } from "@/server/policy/permissions";
import { getUnreadCount } from "@/server/work/notifications";
import { AppShell } from "./_components/app-shell";
import { DeletionNotice } from "./_components/deletion-notice";
import { ShellSkeleton } from "./_components/states";

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}

async function Shell({ children }: { children: ReactNode }) {
  const { actor, workspaceName } = await requireViewer();
  // The bell shows no badge, and no error, if the count cannot be read.
  const unread = await getUnreadCount(actor).catch((error) => {
    logFailure("notification-count-failed", error);
    return null;
  });
  // Nor may the notice about a planned deletion (E11 S146) stop a page.
  const deletion = await readPlannedDeletion(actor).catch((error) => {
    logFailure("workspace-deletion-notice-failed", error);
    return null;
  });
  return (
    <AppShell
      identity={actor.membershipId}
      workspaceName={workspaceName}
      name={actor.name}
      email={actor.email}
      role={ROLE_LABELS[actor.role]}
      items={navigationFor(actor.role)}
      quickAdd={scopeFor(actor.role, "task.create") !== "none"}
      unread={unread}
      notice={
        deletion && (
          <DeletionNotice
            dueAt={deletion.dueAt}
            plannedBy={deletion.plannedBy}
            workspaceName={workspaceName}
            mayCancel={can(actor, "workspace.delete")}
          />
        )
      }
    >
      {children}
    </AppShell>
  );
}
