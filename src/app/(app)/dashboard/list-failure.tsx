"use client";

// The tasks behind one of the five counts could not be read (S47 mockup,
// "error-list"): the chip keeps the chosen count and can still be cleared, and
// the message says what did not load and that the count itself stands.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatCount, PRESET_LABELS, PRESET_TASKS } from "@/lib/dashboard";
import type { SummaryPreset } from "@/lib/task-query";

export function ListFailure({
  chosen,
  count,
  clearHref,
}: {
  chosen: SummaryPreset;
  /** The count above the list; null if it could not be read either. */
  count: number | null;
  clearHref: string;
}) {
  const router = useRouter();
  return (
    <section aria-label="Tasks" className="dashlist">
      <div className="filterbar">
        <span className="fchip">
          {PRESET_LABELS[chosen]}
          <Link href={clearHref}>Clear filter</Link>
        </span>
        {count !== null && count > 0 && (
          <p className="status-note">
            The list is not showing {formatCount(count)}{" "}
            {count === 1 ? "task" : "tasks"} yet.
          </p>
        )}
      </div>
      <div className="alert alert-danger" role="alert">
        <strong>We could not load {PRESET_TASKS[chosen]}.</strong>
        {count !== null && " The count above is still correct."}
      </div>
      <div className="actions">
        <button
          className="btn btn-secondary"
          type="button"
          onClick={() => router.refresh()}
        >
          Try again
        </button>
      </div>
    </section>
  );
}
