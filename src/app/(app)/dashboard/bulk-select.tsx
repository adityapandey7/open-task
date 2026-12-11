"use client";

// The checkboxes of the dashboard list and what a request left on a row (S54).
import { useEffect, useRef } from "react";
import { useBulk } from "./bulk-state";

/** One row's checkbox. Shift+click chooses everything from the last row chosen. */
export function RowCheck({ taskKey }: { taskKey: string }) {
  const { selected, busy, toggle } = useBulk();
  return (
    <label className="selbox">
      <input
        type="checkbox"
        checked={selected.has(taskKey)}
        disabled={busy}
        aria-label={`Select ${taskKey}`}
        onChange={() => {}}
        onClick={(event) => toggle(taskKey, event.shiftKey)}
      />
    </label>
  );
}

/** The header checkbox: mixed while some rows of this page are chosen. */
export function HeaderCheck() {
  const { selected, total, busy, setAll } = useBulk();
  const box = useRef<HTMLInputElement>(null);
  const all = total > 0 && selected.size === total;
  const some = selected.size > 0 && !all;
  useEffect(() => {
    if (box.current) box.current.indeterminate = some;
  }, [some]);
  return (
    <label className="selbox">
      <input
        ref={box}
        type="checkbox"
        checked={all}
        disabled={busy}
        aria-label="Select all rows on this page"
        onChange={() => {}}
        onClick={() => setAll(!all)}
      />
    </label>
  );
}

/** The same choice on a phone, where the table header is not drawn. */
export function SelectAllMobile() {
  const { selected, total, busy, setAll } = useBulk();
  const box = useRef<HTMLInputElement>(null);
  const all = total > 0 && selected.size === total;
  const some = selected.size > 0 && !all;
  useEffect(() => {
    if (box.current) box.current.indeterminate = some;
  }, [some]);
  return (
    <div className="mselall">
      <label className="selbox">
        <input
          ref={box}
          type="checkbox"
          checked={all}
          disabled={busy}
          aria-label={`Select all ${total} on this page`}
          onChange={() => {}}
          onClick={() => setAll(!all)}
        />
      </label>
      <span aria-hidden="true">
        {all ? `All ${total} selected` : `Select all ${total} on this page`}
      </span>
    </div>
  );
}

/** "Updated to Completed" or "Skipped: no deliverable" under a row's title. */
export function RowMark({ taskKey }: { taskKey: string }) {
  const { notes } = useBulk();
  const note = notes.get(taskKey);
  if (!note) return null;
  return <span className={`rowflag ${note.tone}`}>{note.text}</span>;
}
