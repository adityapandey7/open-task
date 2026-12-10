// The shell around every signed-in page (S10). It shows only what the viewer may
// open, but refusing is each page's job (AreaPage): a layout does not run again
// on client-side navigation.
import { Suspense, type ReactNode } from "react";
import { requireViewer } from "@/server/auth/viewer";
import { navigationFor, ROLE_LABELS } from "@/server/policy/areas";
import { scopeFor } from "@/server/policy/permissions";
import { AppShell } from "./_components/app-shell";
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
  return (
    <AppShell
      identity={actor.membershipId}
      workspaceName={workspaceName}
      name={actor.name}
      email={actor.email}
      role={ROLE_LABELS[actor.role]}
      items={navigationFor(actor.role)}
      quickAdd={scopeFor(actor.role, "task.create") !== "none"}
    >
      {children}
    </AppShell>
  );
}
