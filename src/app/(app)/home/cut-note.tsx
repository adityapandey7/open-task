// The line under a My Work section that holds more tasks than it shows
// (S110 mockup). Nothing when every task is there.
import Link from "next/link";

const number = (value: number) => value.toLocaleString("en-IN");

export function CutNote({
  shown,
  total,
  grouped,
}: {
  shown: number;
  total: number;
  /** Today and Upcoming together, under other headings: not simply "due first". */
  grouped?: boolean;
}) {
  if (total <= shown) return null;
  return (
    <p className="mw-cut">
      {grouped
        ? `Showing ${number(shown)} of ${number(total)} tasks.`
        : `Showing the ${number(shown)} tasks due first, out of ${number(total)}.`}{" "}
      Filter this page to narrow the list, or see them all in{" "}
      <Link href="/tasks">Tasks</Link>.
    </p>
  );
}
