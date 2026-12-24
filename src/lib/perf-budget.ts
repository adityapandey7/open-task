// The dashboard's performance budget at 5,000 tasks (E06 S57). Pure constants and
// one helper, shared by the Playwright `perf` project, the server-side timing
// test and the seed's unit test. Changing a number here changes what fails, so
// never raise one to make a slow build pass: find the cause instead.

/** The conditions the numbers below are measured under (E06 plan, open question 1). */
export const PERF_ASSUMPTIONS = [
  "One workspace of 5,000 tasks, with a second (noise) workspace in the same database",
  "Production build (next build, next start) on the local port, against Docker Postgres",
  "Desktop Chromium, 1280x800, no network or CPU throttling",
  "One warm-up request is made before measuring, so a cold connection pool is not counted",
  "Real network and device numbers wait for deployment (S94)",
] as const;

/** The size of the data the budgets are measured at. */
export const PERF_SEED = {
  /** The workspace the budgets are measured in. */
  main: {
    name: "Perf Studio",
    tasks: 5000,
    clients: 50,
    projects: 150,
    /** People with a login, the Admin included. */
    members: 20,
    managers: 3,
    tags: 12,
    /** Tasks with an approval request. */
    approvals: 200,
    seed: 5000,
  },
  /** Another workspace, so queries are tested with other tenants' rows present. */
  noise: {
    name: "Perf Noise",
    tasks: 1000,
    clients: 10,
    projects: 30,
    members: 6,
    managers: 1,
    tags: 5,
    approvals: 40,
    seed: 1000,
  },
} as const;

/** What the browser tests fail above, in milliseconds. */
export const PERF_BUDGET = {
  /** Navigation start until the summary and the first rows are visible. */
  dashboardLoadMs: 2000,
  /** Median of this many loads. */
  dashboardLoadSamples: 3,
  /** A filter input until the rows are updated. */
  filterChangeMs: 500,
  /** Median of this many changes. */
  filterChangeSamples: 5,
} as const;

/**
 * What the server-side test fails above (median of `SERVER_SAMPLES` calls, one
 * warm-up call first). Tighter than the browser budgets: they leave room for
 * rendering and the network hop.
 */
export const SERVER_BUDGET_MS = {
  summary: 100,
  attention: 100,
  filteredList: 100,
  /** A grouped list: one groupBy, the names, and one page query per group on the page. */
  groupedList: 100,
  /** The Kanban board (S55): one groupBy, then the first 50 cards of each column. */
  kanban: 100,
  /**
   * The Calendar (S56): one groupBy by due date over the visible grid, the due
   * dates that place the chips, the chips themselves, the counts and one day.
   */
  calendar: 100,
  /** An import of IMPORT_PERF_ROWS rows (S76), Start to done, every chunk. Measured 20.7 s (26 chunks, one run, local Docker Postgres); bound about twice that. */
  import: 40_000,
  /** An export of 5,000 tasks (S78) to CSV, read to the last byte. */
  export: 500,
  /**
   * The same export to Excel (S129). The workbook is the CSV read (about 220 ms) plus about 190 ms
   * inside `write-excel-file` (per-cell XML building in node_modules, no option to switch it off);
   * 400 to 433 ms on a quiet machine, 520 to 585 ms under moderate load. Bound set with that margin.
   */
  exportXlsx: 800,
  /** The same export to PDF (S147). Measured 2.1 to 2.5 s; bound about twice that. */
  exportPdf: 5000,
  /**
   * The longest time the server answers nobody while it makes that PDF. Measured 122 to
   * 124 ms, which is pdfkit closing all pages at once; bound about twice that.
   */
  exportPdfWait: 250,
} as const;
/** The rows of the import the budget above is measured at. */
export const IMPORT_PERF_ROWS = 5000;
export const SERVER_SAMPLES = 5;

/** The middle value; the mean of the two middle values for an even count. */
export function median(values: readonly number[]): number {
  if (values.length === 0) throw new Error("median of nothing");
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}
