import Link from "next/link";

/**
 * What an empty filtered list says. A value the viewer may not use gets its own
 * copy, which names nothing and says nothing about whether it exists.
 */
export function FilterEmpty({
  forced,
  clearHref,
  fromSharedView = false,
}: {
  forced: boolean;
  clearHref: string;
  /** A view someone else shared is open: say nothing of what others see. */
  fromSharedView?: boolean;
}) {
  if (fromSharedView) {
    return (
      <div className="empty wide">
        <h3>No tasks match this view</h3>
        <p>None of the tasks you can access match it right now.</p>
        <Link className="btn btn-secondary" href={clearHref}>
          Show all my tasks
        </Link>
      </div>
    );
  }
  return forced ? (
    <div className="empty wide">
      <h3>No tasks to show</h3>
      <p>
        One filter in this link is not available to you, so nothing is returned.
        Remove it to see your tasks.
      </p>
      <Link className="btn btn-primary" href={clearHref}>
        Clear all filters
      </Link>
    </div>
  ) : (
    <div className="empty wide">
      <h3>No tasks match these filters</h3>
      <p>Clear the filters to see every task you may see.</p>
      <Link className="btn btn-secondary" href={clearHref}>
        Clear all filters
      </Link>
    </div>
  );
}
