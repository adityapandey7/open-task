"use client";

import { LoadFailed } from "../../_components/load-failed";

export default function TagsError({ retry }: { retry: () => void }) {
  return <LoadFailed title="Tags" what="the tags" retry={retry} />;
}
