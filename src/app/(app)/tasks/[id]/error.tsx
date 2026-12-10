"use client";

import { LoadFailed } from "../../_components/load-failed";

export default function TaskError({ retry }: { retry: () => void }) {
  return <LoadFailed title="Task" what="this task" retry={retry} />;
}
