import type { Metadata } from "next";
import type { Viewer } from "@/server/auth/viewer";
import { failReadForTest } from "@/server/jobs/test-clock";
import { getTagSettings } from "@/server/work/tag-settings";
import { AreaPage } from "../../_components/area-page";
import { Denied } from "../../_components/states";
import { TagsLoading } from "./loading-tags";
import { TagsView } from "./tags-view";

export const metadata: Metadata = {
  title: "Tags - Open Task",
};

export default function TagsPage({
  searchParams,
}: {
  searchParams: Promise<{ probe?: string }>;
}) {
  return (
    <AreaPage area="settings" fallback={<TagsLoading />}>
      {(viewer) => <Tags viewer={viewer} searchParams={searchParams} />}
    </AreaPage>
  );
}

async function Tags({
  viewer: { actor },
  searchParams,
}: {
  viewer: Viewer;
  searchParams: Promise<{ probe?: string }>;
}) {
  // Under the test flag only: lets a test see the failed read.
  failReadForTest((await searchParams).probe);
  const tags = await getTagSettings(actor);
  if (!tags) return <Denied />;
  return <TagsView viewer={actor.membershipId} tags={tags} />;
}
