"use client";

// The first load of a grouped link (S51 mockup state 11): the grouping is known
// from the address at once, so the button names it and the filter buttons keep
// their place while placeholder headings and rows stand in for the groups. An
// ungrouped address gets the status line and whatever the page draws for it.
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { groupLabel } from "@/lib/task-groups";
import { parseTaskQuery } from "@/lib/task-query";
import { BAR, barLabel } from "./filter-bar";

export function GroupLoading({ otherwise = null }: { otherwise?: ReactNode }) {
  const query = parseTaskQuery(new URLSearchParams(useSearchParams().toString()));
  const status = <p role="status">Loading tasks...</p>;
  if (!query.group) {
    return (
      <>
        {status}
        {otherwise}
      </>
    );
  }
  return (
    <div data-testid="group-loading">
      <div className="tg-row">
        <button type="button" className="tf-btn tg-btn has" disabled>
          <span className="gl">Group by:</span>{" "}
          <strong>{groupLabel(query.group)}</strong>
        </button>
      </div>
      <div className="tf-bar">
        <div className="tf-desk" role="group" aria-label="Filters">
          {BAR.map((field) => (
            <button type="button" className="tf-btn" disabled key={field}>
              {barLabel(field)}
            </button>
          ))}
        </div>
        <div className="tf-mob">
          <button type="button" className="tf-btn" disabled>
            Filters
          </button>
        </div>
      </div>
      {status}
      <div className="taskwrap" aria-hidden="true">
        {[3, 2, 2].map((rows, group) => (
          <div key={group} style={{ padding: "var(--space-3) var(--space-4)" }}>
            <span className="skel grp" />
            {Array.from({ length: rows }, (_, row) => (
              <span className="skel row" key={row} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
