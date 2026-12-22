// Every portal page goes through here: it is where the server refuses.
import { Suspense, type ReactNode } from "react";
import { requirePortalViewer, type PortalViewer } from "@/server/auth/viewer";

export function PortalPage({
  children,
  fallback,
}: {
  /** Called only for a client user, so load the page's data in here. */
  children: (viewer: PortalViewer) => ReactNode;
  /** Shown while the page loads: only what the shell around it already knows. */
  fallback?: ReactNode;
}) {
  return (
    <Suspense fallback={fallback}>
      <Allowed>{children}</Allowed>
    </Suspense>
  );
}

async function Allowed({
  children,
}: {
  children: (viewer: PortalViewer) => ReactNode;
}) {
  return children(await requirePortalViewer());
}
