// The "Next 5 dates" card of the rule form and the rule page (E08 S66 mockup 2,
// 3, 4, 9, 10). It is a polite live region, so a change of the schedule is read
// out. Plain markup: the form (client) and the page (server) both draw it.
import type { PreviewRow } from "@/lib/recurrence-view";

export function NextDates({
  title = "Next 5 dates",
  summary,
  rows,
  foot,
  invalid = false,
  empty = "No more dates: the rule ends first.",
}: {
  title?: string;
  summary: string;
  rows: PreviewRow[];
  foot?: string | null;
  /** The schedule cannot be worked out yet: the card is dimmed (state 5). */
  invalid?: boolean;
  empty?: string;
}) {
  return (
    <aside
      className={invalid ? "rc-preview dim" : "rc-preview"}
      aria-live="polite"
      aria-label="Next 5 dates"
    >
      <h2>{title}</h2>
      <p className="rc-sum">{summary}</p>
      {!invalid &&
        (rows.length === 0 ? (
          <p className="rc-sum">{empty}</p>
        ) : (
          <ol>
            {rows.map((row) => (
              <li key={row.iso}>
                <span className="d">
                  {row.date}
                  {row.clamped && <span className="rc-clamp">last day</span>}
                </span>
                <span className="m">{row.due}</span>
              </li>
            ))}
          </ol>
        ))}
      {foot && <p className="rc-foot-note">{foot}</p>}
    </aside>
  );
}
