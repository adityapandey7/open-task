// The five counts of the dashboard (S47). Each is a link to the list it counts.
import Link from "next/link";
import {
  cardNote,
  formatCount,
  PRESET_LABELS,
  presetHref,
  type SummaryCounts,
} from "@/lib/dashboard";
import { SUMMARY_PRESETS, type SummaryPreset } from "@/lib/task-query";

const TONES: Partial<Record<SummaryPreset, string>> = {
  overdue: "over",
  waiting: "wait",
};

export function SummaryBar({
  counts,
  chosen,
  now,
}: {
  counts: SummaryCounts;
  chosen: SummaryPreset | null;
  now: Date;
}) {
  return (
    <section aria-labelledby="sum-h">
      <h2 className="sr" id="sum-h">
        Summary of permitted tasks
      </h2>
      <ul className="stats">
        {SUMMARY_PRESETS.map((preset) => {
          const count = counts[preset];
          const classes = ["stat", TONES[preset], count === 0 && "zero"]
            .filter(Boolean)
            .join(" ");
          return (
            <li key={preset}>
              <Link
                className={classes}
                href={presetHref(preset)}
                aria-current={chosen === preset ? "true" : undefined}
                data-preset={preset}
              >
                <span className="num">{formatCount(count)}</span>
                <span className="lbl">{PRESET_LABELS[preset]}</span>
                <span className="sub">
                  {chosen === preset
                    ? "Showing in the list"
                    : cardNote(preset, now)}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
