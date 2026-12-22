"use client";

// Holds the choice of rows and the last result for the dashboard list (S54).
// The choice belongs to one page of one list: when the address of the list
// changes, the choice is dropped and a notice says so. The rows and the bar
// share it through context; the table and its rows stay server-rendered.
import { useState, type ReactNode } from "react";
import { keysBetween, reasonTitle } from "@/lib/bulk-edit";
import type { BulkOptions } from "@/server/work/bulk";
import { BulkPanel, type Report } from "./bulk-panel";
import {
  BulkContext,
  type BulkRow,
  type BulkState,
  type RowNote,
} from "./bulk-state";

interface Picked {
  /** The list (address) the keys were chosen on. */
  identity: string;
  keys: string[];
  /** The row a Shift+click counts from. */
  anchor: string | null;
}

export function BulkProvider({
  viewerId,
  rows,
  identity,
  options,
  children,
}: {
  viewerId: string;
  rows: BulkRow[];
  /** The address of this page of the list. */
  identity: string;
  options: BulkOptions;
  children: ReactNode;
}) {
  const [picked, setPicked] = useState<Picked>({
    identity,
    keys: [],
    anchor: null,
  });
  const [stored, setStored] = useState<{ identity: string; report: Report } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);

  const order = rows.map((row) => row.key);
  const here = picked.identity === identity;
  // Rows that left the page (a changed task no longer matches) drop out.
  const chosen = here ? order.filter((key) => picked.keys.includes(key)) : [];
  const cleared = !here && picked.keys.length > 0;
  const report = stored?.identity === identity ? stored.report : null;

  const select = (keys: string[], anchor: string | null) =>
    setPicked({ identity, keys, anchor });

  const notes = new Map<string, RowNote>();
  if (report) {
    for (const key of report.updated) {
      notes.set(key, { tone: "ok", text: report.updatedText });
    }
    for (const skip of report.skipped) {
      notes.set(skip.key, {
        tone: "warn",
        text: `Skipped: ${reasonTitle(skip).toLowerCase()}`,
      });
    }
  }

  const state: BulkState = {
    selected: new Set(chosen),
    total: rows.length,
    busy,
    notes,
    toggle: (key, range) => {
      if (busy) return;
      const base = here ? chosen : [];
      if (range && picked.anchor && order.includes(picked.anchor) && here) {
        const span = keysBetween(order, picked.anchor, key);
        select([...new Set([...base, ...span])], key);
      } else {
        select(
          base.includes(key) ? base.filter((k) => k !== key) : [...base, key],
          key,
        );
      }
    },
    setAll: (on) => {
      if (!busy) select(on ? order : [], null);
    },
  };

  return (
    <BulkContext.Provider value={state}>
      <BulkPanel
        viewerId={viewerId}
        rows={rows}
        chosen={chosen}
        options={options}
        report={report}
        busy={busy}
        cleared={cleared}
        onBusy={setBusy}
        onReport={(next) =>
          setStored(next ? { identity, report: next } : null)
        }
        onDismissCleared={() => select([], null)}
        onClear={() => select([], null)}
        onChoose={(keys) => select(keys, null)}
      />
      {/* The rows dim while a request runs, as they do for a change of filter. */}
      <div className={busy ? "bulkbusy" : undefined}>{children}</div>
    </BulkContext.Provider>
  );
}
