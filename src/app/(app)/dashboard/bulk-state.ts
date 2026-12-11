"use client";

// What the rows of the dashboard list and the bulk bar share (S54): which rows
// are chosen, whether a request is running and what the last one did to each row.
import { createContext, useContext } from "react";

/** A row as the bar and its dialogs need it. */
export interface BulkRow {
  key: string;
  /** The version the list showed; a change is refused if the task moved on. */
  version: number;
  title: string;
  client: string | null;
}

/** A note under a row's title after a request, until it is dismissed. */
export interface RowNote {
  tone: "ok" | "warn";
  text: string;
}

export interface BulkState {
  /** The rows of this page that are chosen. */
  selected: ReadonlySet<string>;
  /** Rows on this page. */
  total: number;
  /** A request is running: nothing may change until it answers. */
  busy: boolean;
  notes: ReadonlyMap<string, RowNote>;
  /** `range` is Shift held: everything from the last row chosen. */
  toggle: (key: string, range: boolean) => void;
  setAll: (on: boolean) => void;
}

export const BulkContext = createContext<BulkState | null>(null);

export function useBulk(): BulkState {
  const state = useContext(BulkContext);
  if (!state) throw new Error("Used outside the bulk edit.");
  return state;
}
