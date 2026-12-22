// The list's quick filters for tasks an email made (E10 S82 mockup): All tasks,
// Needs triage (with its count) and From email; and for the people who confirm a
// reported Done (S86), Awaiting confirmation with its count. Links, so the server
// sends the new list; shown once an email has made a task the viewer can see.
import Link from "next/link";
import { taskQueryHref, type EmailChoice, type TaskQuery } from "@/lib/task-query";

const CHIPS: { id: EmailChoice | null; label: string }[] = [
  { id: null, label: "All tasks" },
  { id: "triage", label: "Needs triage" },
  { id: "any", label: "From email" },
  { id: "confirm", label: "Awaiting confirmation" },
];

export function QuickFilters({
  path,
  query,
  counts,
}: {
  path: string;
  query: TaskQuery;
  counts: { email: number; triage: number; confirm: number };
}) {
  if (counts.email === 0 && counts.confirm === 0 && query.email === null) return null;
  return (
    <div className="quickfilters" role="group" aria-label="Quick filters">
      {CHIPS.filter(
        // The confirm chip is for the people who may confirm, while a report waits
        // or while it is the chosen filter.
        ({ id }) => id !== "confirm" || counts.confirm > 0 || query.email === "confirm",
      ).map(({ id, label }) => {
        const on = query.email === id;
        const count =
          id === "triage" ? counts.triage : id === "confirm" ? counts.confirm : null;
        return (
          <Link
            key={label}
            className={on ? "qf on" : "qf"}
            aria-current={on ? "true" : undefined}
            href={taskQueryHref(path, { ...query, email: id, page: 1 })}
          >
            {label}
            {count !== null && count > 0 && (
              <span className="badge warn">{count}</span>
            )}
          </Link>
        );
      })}
    </div>
  );
}
