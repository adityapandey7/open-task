"use client";

import type { AreaId } from "@/server/policy/areas";
import { useAreaLabel } from "./shell-context";
import { PageLoading } from "./states";

export function AreaLoading({ area }: { area: AreaId }) {
  return <PageLoading title={useAreaLabel(area)} />;
}
