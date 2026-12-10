"use client";

import { useAreaLabel } from "../_components/shell-context";
import { SkeletonRows } from "../_components/states";

export function ClientsLoading() {
  return (
    <>
      <h1>{useAreaLabel("clients")}</h1>
      <p role="status">Loading...</p>
      <div className="section">
        <SkeletonRows rows={4} />
      </div>
    </>
  );
}
