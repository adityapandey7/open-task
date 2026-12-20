// The fake Google Sheets fetcher (E09 S77). The real one is behind the adapter
// in src/server/import/sheet-fetcher.ts; the e2e server (E2E_TEST_CLOCK=1) and
// the integration tests use this one, so that no test reaches the network.
//
// The sheet id chooses what happens: its first letters name a scenario. Any
// address other than the export address that the app builds is refused, so a
// test also shows that the app fetched only that.
import type { SheetFetcher, SheetFetchResult } from "../../src/server/import/sheet-fetcher";

const EXPORT =
  /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]{20,100})\/export\?format=csv(?:&gid=(\d{1,15}))?$/;

const HEADERS = ["Task", "Client", "Project", "Owner", "Status", "Due", "Priority", "Tags"];

/** A tasks sheet like the mockup's: 8 columns, the given number of rows. */
export function sheetCsv(rows: number, unique: string, tab = ""): string {
  const lines = [HEADERS.join(",")];
  const first = [
    ["Draft Q1 newsletter", "Northwind Foods", "Email", "Neha Iyer", "In progress", "2027-01-15", "High", "email"],
    ["Refresh landing page hero", "Bluebird Dental", "Website", "Arjun Rao", "Not started", "2027-01-22", "Medium", "web"],
    ["Quarterly analytics report", "Harbor & Pine", "Reporting", "Karan Mehta", "Waiting on client", "2027-01-31", "Medium", ""],
  ];
  for (let i = 0; i < rows; i += 1) {
    const row =
      i < first.length
        ? [...first[i]]
        : [`Sheet task ${i + 1} ${unique}`, `Client ${i % 7}`, "Project", "Neha Iyer", "Not started", "2027-03-01", "Low", ""];
    if (i === 0 && tab) row[0] = `${row[0]} (tab ${tab})`;
    else if (i === 0) row[0] = `${row[0]} ${unique}`;
    lines.push(row.join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** How long the scenario "hold" keeps the page waiting. */
export const HOLD_MS = 2_500;

export const fakeSheetFetcher: SheetFetcher = {
  async fetchCsv(url): Promise<SheetFetchResult> {
    const match = EXPORT.exec(url);
    if (!match) return { status: "unavailable" };
    const [, id, gid] = match;
    const ok = (text: string): SheetFetchResult => ({ status: "ok", bytes: Buffer.from(text) });
    if (id.startsWith("private")) return { status: "not-shared" };
    if (id.startsWith("missing")) return { status: "not-found" };
    if (id.startsWith("slow")) return { status: "timeout" };
    if (id.startsWith("down")) return { status: "unavailable" };
    if (id.startsWith("huge")) return { status: "too-large", size: 7.2 * 1024 * 1024 };
    if (id.startsWith("pdf")) return { status: "not-csv" };
    if (id.startsWith("html")) return ok("<!DOCTYPE html><html><body>Sign in</body></html>");
    if (id.startsWith("rows")) return ok(sheetCsv(5_001, id));
    if (id.startsWith("wide")) {
      const wide = Array.from({ length: 51 }, (_, i) => `H${i}`);
      return ok(`${wide.join(",")}\r\n${wide.map(() => "v").join(",")}\r\n`);
    }
    if (id.startsWith("headeronly")) return ok(`${HEADERS.join(",")}\r\n`);
    if (id.startsWith("blank")) return ok("");
    if (id.startsWith("hold")) {
      await pause(HOLD_MS);
      return ok(sheetCsv(148, id, gid));
    }
    return ok(sheetCsv(148, id, gid));
  },
};
