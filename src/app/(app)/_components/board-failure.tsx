"use client";

// The board could not be read (S55 mockup state 15): one message in place of
// the board, with Try again and the List view of the same filters, which reads
// the same query and may still work. The toolbar and filters stay.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { viewQuery } from "@/lib/kanban";
import { taskQueryHref, type TaskQuery } from "@/lib/task-query";

export function BoardFailure({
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
        <strong>We could not load the board.</strong> Something went wrong on
        our side. Your filters are still set.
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
          href={taskQueryHref(path, viewQuery(query, "list"))}
        >
          Open the List view
        </Link>
      </div>
    </div>
  );
}
