import type { Metadata } from "next";
import type { Viewer } from "@/server/auth/viewer";
import { failReadForTest } from "@/server/jobs/test-clock";
import { getCustomFields } from "@/server/work/custom-fields";
import { AreaPage } from "../../_components/area-page";
import { FieldsView } from "./fields-view";
import { FieldsDenied, FieldsLoading, SimpleGate } from "./gates";

export const metadata: Metadata = {
  title: "Custom fields - Open Task",
};

type Search = { created?: string; saved?: string; probe?: string };

export default function CustomFieldsPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  return (
    <AreaPage
      area="settings"
      fallback={<FieldsLoading />}
      denied={<FieldsDenied />}
    >
      {(viewer) => <Fields viewer={viewer} searchParams={searchParams} />}
    </AreaPage>
  );
}

async function Fields({
  viewer: { actor, workspaceName },
  searchParams,
}: {
  viewer: Viewer;
  searchParams: Promise<Search>;
}) {
  const search = await searchParams;
  // Under the test flag only: lets a test see the failed read.
  failReadForTest(search.probe);
  const page = await getCustomFields(actor);
  if (page.status === "denied") return <FieldsDenied />;
  if (page.status === "simple") {
    return <SimpleGate workspaceName={workspaceName} kept={page.kept} />;
  }
  const created = typeof search.created === "string" ? search.created : null;
  const saved = typeof search.saved === "string" ? search.saved : null;
  return (
    // The router keeps a visited list alive; a new key starts its toast afresh.
    <FieldsView
      key={`${created ?? ""}/${saved ?? ""}`}
      viewer={actor.membershipId}
      active={page.active}
      archived={page.archived}
      created={created}
      saved={saved}
    />
  );
}
