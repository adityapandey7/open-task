"use client";

// A grouped list whose headings or rows could not be read (S51 mockup state 13):
// no list at all, because a list with wrong or missing counts is worse than
// none. The filters and the grouping stay set.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { taskQueryHref, type TaskQuery } from "@/lib/task-query";

export function GroupFailure({
  path,
  query,
}: {
  path: string;
  query: TaskQuery;
}) {
  const router = useRouter();
  return (
    <div className="glist-fail">
      <div className="alert alert-danger" role="alert">
        <strong>We could not load grouped tasks.</strong> Something went wrong
        on our side. Your filters and grouping are still set.
      </div>
      <div className="actions">
        <button
          className="btn btn-secondary"
          type="button"
          onClick={() => router.refresh()}
        >
          Try again
        </button>
        <Link
          className="btn btn-secondary"
          href={taskQueryHref(path, { ...query, group: null, page: 1 })}
        >
          Show ungrouped list
        </Link>
      </div>
    </div>
  );
}
