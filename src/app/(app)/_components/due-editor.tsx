"use client";

// The due-date choice of the filter bar (S50 mockup): one of Any date, This
// week, Overdue or a Custom range, never several. In the desktop popover the
// first three apply at once and a custom range waits for Apply; in the phone
// sheet every valid change goes to the sheet's draft and "Show N tasks" applies
// it. A range whose end is before its start is never applied: the message shows
// as soon as both dates are filled, Apply stays off and the address, the chips
// and the list stay as they were.
import { useId, useState } from "react";
import { day } from "@/lib/dates";
import {
  dueLabel,
  dueMode,
  dueRangeError,
  weekLong,
  type DueMode,
} from "@/lib/task-filters";
import type { DuePreset, TaskQuery } from "@/lib/task-query";
import { localToday } from "@/lib/work-day";

export type DueValue = Pick<TaskQuery, "due" | "dueFrom" | "dueTo">;

const Alert = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
    <path d="M12 7v6M12 16.5v.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

const keyOf = (value: DueValue) =>
  `${value.due ?? ""}|${value.dueFrom ?? ""}|${value.dueTo ?? ""}`;

function toValue(choice: DueMode, from: string, to: string): DueValue {
  if (choice === "this-week" || choice === "overdue" || choice === "today") {
    return { due: choice as DuePreset, dueFrom: null, dueTo: null };
  }
  if (choice === "custom") {
    return { due: null, dueFrom: from || null, dueTo: to || null };
  }
  return { due: null, dueFrom: null, dueTo: null };
}

export function DueEditor({
  value,
  where,
  now,
  onCommit,
  onInvalid,
}: {
  value: DueValue;
  where: "popover" | "sheet";
  now: Date;
  onCommit: (next: DueValue) => void;
  /** The sheet is told whether what is typed can be applied. */
  onInvalid?: (invalid: boolean) => void;
}) {
  const id = useId();
  const applied = keyOf(value);
  const [seen, setSeen] = useState(applied);
  const [choice, setChoice] = useState<DueMode>(dueMode(value));
  const [from, setFrom] = useState(value.dueFrom ?? "");
  const [to, setTo] = useState(value.dueTo ?? "");
  // The address moved on (Apply, a chip, Clear all): the editor follows it.
  if (seen !== applied) {
    setSeen(applied);
    setChoice(dueMode(value));
    setFrom(value.dueFrom ?? "");
    setTo(value.dueTo ?? "");
  }

  const error = choice === "custom" ? dueRangeError(from, to) : null;
  const empty = choice === "custom" && !from && !to;
  const sheet = where === "sheet";

  // What this editor sends up is already what it shows: only a change from
  // outside (a chip, Clear all) is followed.
  const commit = (next: DueValue) => {
    setSeen(keyOf(next));
    onCommit(next);
  };

  const change = (next: DueMode, nextFrom: string, nextTo: string) => {
    setChoice(next);
    setFrom(nextFrom);
    setTo(nextTo);
    const bad = next === "custom" ? dueRangeError(nextFrom, nextTo) : null;
    if (sheet) {
      onInvalid?.(bad !== null);
      if (!bad) commit(toValue(next, nextFrom, nextTo));
    } else if (next !== "custom") {
      commit(toValue(next, nextFrom, nextTo));
    }
  };

  const today = day(localToday(now));
  const choices: { mode: DueMode; label: string; note: string }[] = [
    { mode: "any", label: "Any date", note: "" },
    { mode: "this-week", label: "This week", note: weekLong(now) },
    {
      mode: "overdue",
      label: "Overdue",
      note: `Due before today (${today}), not Completed or Parked`,
    },
    { mode: "custom", label: "Custom range", note: "Either end may stay empty" },
  ];

  const status = error
    ? "Not applied"
    : (dueLabel(value, now) ?? "No date filter");

  return (
    <div className="tf-due">
      <ul className="tf-opts" role="radiogroup" aria-label="Due date">
        {choices.map(({ mode, label, note }) => (
          <li key={mode}>
            <label className="tf-opt">
              <input
                type="radio"
                name={`${id}-due`}
                checked={choice === mode}
                onChange={() => change(mode, from, to)}
              />
              <span>
                {label}
                {note && <small>{note}</small>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <div className="tf-dates">
        <label>
          From
          <input
            type="date"
            value={from}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-err` : undefined}
            onChange={(event) => change("custom", event.target.value, to)}
          />
        </label>
        <label>
          To
          <input
            type="date"
            value={to}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-err` : undefined}
            onChange={(event) => change("custom", from, event.target.value)}
          />
        </label>
      </div>
      {error && (
        <p className="tf-err" id={`${id}-err`} role="alert">
          <Alert />
          <span>{error}</span>
        </p>
      )}
      {!sheet && (
        <div className="tf-foot">
          <span>{status}</span>
          <span className="tf-actions">
            <button
              type="button"
              className="tf-link"
              disabled={keyOf(value) === "||" && choice === "any"}
              onClick={() => change("any", "", "")}
            >
              Clear
            </button>
            <button
              type="button"
              className="btn btn-primary btn-small"
              disabled={choice !== "custom" || error !== null || empty}
              onClick={() => commit(toValue("custom", from, to))}
            >
              Apply
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
