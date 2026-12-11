"use client";

import { LoadFailed } from "../_components/load-failed";

export default function DashboardError({ retry }: { retry: () => void }) {
  return <LoadFailed title="Dashboard" what="the dashboard" retry={retry} />;
}
