"use client";

// The first load of a grouped link (S51 mockup state 11): the grouping is known
// from the address at once, so the button names it while placeholder headings
// and rows stand in for the groups. Nothing at all for an ungrouped address.
import { useSearchParams } from "next/navigation";
import { groupLabel } from "@/lib/task-groups";
import { parseTaskQuery } from "@/lib/task-query";

export function GroupLoading() {
  const query = parseTaskQuery(new URLSearchParams(useSearchParams().toString()));
  if (!query.group) return null;
  return (
    <div data-testid="group-loading">
      <div className="tg-row">
        <button type="button" className="tf-btn tg-btn has" disabled>
          <span className="gl">Group by:</span>{" "}
          <strong>{groupLabel(query.group)}</strong>
        </button>
      </div>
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
