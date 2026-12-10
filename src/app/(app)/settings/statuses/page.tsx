import type { Metadata } from "next";
import { AreaPage } from "../../_components/area-page";
import { Denied } from "../../_components/states";
import type { Viewer } from "@/server/auth/viewer";
import { getStatusSettings } from "@/server/work/status-settings";
import { StatusesLoading } from "./loading-statuses";
import { StatusesView } from "./statuses-view";

export const metadata: Metadata = {
  title: "Task statuses - Open Task",
};

export default function StatusesPage() {
  return (
    <AreaPage area="settings" fallback={<StatusesLoading />}>
      {(viewer) => <Statuses viewer={viewer} />}
    </AreaPage>
  );
}

async function Statuses({ viewer: { actor } }: { viewer: Viewer }) {
  const settings = await getStatusSettings(actor);
  if (!settings) return <Denied />;
  return <StatusesView viewer={actor.membershipId} settings={settings} />;
}
