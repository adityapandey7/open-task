import { ignoredNotice, filterCount, type FilterOptions } from "@/lib/task-filters";
import type { TaskQuery } from "@/lib/task-query";

/**
 * "Part of this link was not a valid filter and was ignored." The filter bar
 * draws it, except on the task lists, where it stands above the toolbar because
 * it may be about the grouping (S51 mockup state 15).
 */
export function IgnoredNotice({
  ignored,
  query,
  options,
}: {
  /** Filters of the address that held an unusable value and lost it. */
  ignored: string[];
  query: TaskQuery;
  options: FilterOptions;
}) {
  if (ignored.length === 0) return null;
  const { headline, detail } = ignoredNotice(
    ignored,
    filterCount(query) > 0,
    !options.custom,
  );
  return (
    <div className="alert alert-info tf-notice">
      <strong>{headline}</strong> {detail}
    </div>
  );
}
