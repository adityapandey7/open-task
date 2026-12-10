"use client";

import { LoadFailed } from "../../_components/load-failed";

export default function StatusesError({ retry }: { retry: () => void }) {
  return (
    <LoadFailed title="Task statuses" what="the statuses" retry={retry} />
  );
}
