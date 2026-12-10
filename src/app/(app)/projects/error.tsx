"use client";

import { LoadFailed } from "../_components/load-failed";

export default function ProjectsError({ retry }: { retry: () => void }) {
  return <LoadFailed title="Projects" what="your projects" retry={retry} />;
}
