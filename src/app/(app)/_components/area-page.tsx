// Every signed-in page goes through here: it is where the server refuses.
import { Suspense, type ReactNode } from "react";
import { requireViewer, type Viewer } from "@/server/auth/viewer";
import { canOpen, type AreaId } from "@/server/policy/areas";
import { AreaLoading } from "./area-loading";
import { SameViewer } from "./shell-context";
import { Denied } from "./states";

interface Props {
  area: AreaId;
  /** Shown while loading, instead of the area's name and placeholder lines. */
  fallback?: ReactNode;
  /** Shown to a viewer who may not open the area. */
  denied?: ReactNode;
  /**
   * The page. Called only for a viewer allowed into the area, so load its data
   * in here (or in components rendered from here), never outside.
   */
  children: (viewer: Viewer) => ReactNode;
}

export function AreaPage({ fallback, ...props }: Props) {
  return (
    <Suspense fallback={fallback ?? <AreaLoading area={props.area} />}>
      <Allowed {...props} />
    </Suspense>
  );
}

async function Allowed({
  area,
  denied = <Denied />,
  children,
}: Omit<Props, "fallback">) {
  const viewer = await requireViewer();
  return (
    <SameViewer identity={viewer.actor.membershipId}>
      {canOpen(viewer.actor.role, area) ? children(viewer) : denied}
    </SameViewer>
  );
}
