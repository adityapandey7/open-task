import Link from "next/link";

/**
 * What an empty filtered list says. A value the viewer may not use gets its own
 * copy, which names nothing and says nothing about whether it exists.
 */
export function FilterEmpty({
  forced,
  clearHref,
  fromSharedView = false,
  custom,
  repeat,
  groupedBy,
}: {
  forced: boolean;
  /** With `groupedBy`, an address that keeps the grouping. */
  clearHref: string;
  /** "status": the list is grouped, and clearing the filters keeps that (S51). */
  groupedBy?: string | null;
  /** A view someone else shared is open: say nothing of what others see. */
  fromSharedView?: boolean;
  /**
   * Custom field filters are on (E08 S69): they are named, and can be cleared
   * on their own.
   */
  custom?: { words: string; clearHref: string } | null;
  /** The list is filtered on Recurring (E08 S66): its own words and way out. */
  repeat?: { title: string; text: string; clearHref: string } | null;
}) {
  if (fromSharedView) {
    return (
      <div className="empty wide">
        <h3>No tasks match this view</h3>
        <p>None of the tasks you can access match it right now.</p>
        <Link className="btn btn-primary" href={clearHref}>
          Show all my tasks
        </Link>
      </div>
    );
  }
  if (custom && !forced) {
    return (
      <div className="empty wide">
        <h3>No tasks match these custom field filters</h3>
        <p>
          No task has {custom.words}, with your other filters. Tasks without a
          value never match a field filter.
        </p>
        <p className="tf-emptyacts">
          <Link className="btn btn-secondary" href={custom.clearHref}>
            Clear custom field filters
          </Link>
          <Link className="btn btn-secondary" href={clearHref}>
            Clear all filters
          </Link>
        </p>
      </div>
    );
  }
  if (repeat && !forced) {
    return (
      <div className="empty wide">
        <h3>{repeat.title}</h3>
        <p>{repeat.text}</p>
        <p className="tf-emptyacts">
          <Link className="btn btn-secondary" href={repeat.clearHref}>
            Clear Repeats filter
          </Link>
          <Link className="btn btn-secondary" href={clearHref}>
            Clear all filters
          </Link>
        </p>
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
  ) : groupedBy ? (
    <div className="empty wide">
      <h3>No tasks match these filters</h3>
      <p>
        Try removing a filter, or widen the date range. Grouping by {groupedBy}{" "}
        is kept.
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
