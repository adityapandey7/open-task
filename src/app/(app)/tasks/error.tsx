"use client";

import { LoadFailed } from "../_components/load-failed";

export default function TasksError({ retry }: { retry: () => void }) {
  return <LoadFailed title="Tasks" what="your tasks" retry={retry} />;
}
