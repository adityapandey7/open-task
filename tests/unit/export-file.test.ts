// E09 S78: the rows of an export, the CSV and the workbook. Text a spreadsheet
// would run as a formula is stored as text, and the workbook holds no formula.
import { describe, expect, it } from "vitest";
import {
  capNotice,
  EXPORT_CAP,
  EXPORT_COLUMNS,
  exportFileName,
  exportRecord,
  parseExportFormat,
  type ExportSource,
} from "../../src/lib/export-file";
import { parseCsv } from "../../src/lib/tabular";
import { csvStream, xlsxBuffer } from "../../src/server/export/write-file";
import { unzipText } from "../support/unzip";

const task = (over: Partial<ExportSource> = {}): ExportSource => ({
  number: 107,
  title: "Spring page",
  priority: "MEDIUM",
  visibility: "INTERNAL",
  approvalState: "NONE",
  startDate: new Date("2026-12-15T00:00:00Z"),
  dueDate: new Date("2026-12-23T00:00:00Z"),
  owner: { name: "Priya N.", email: "priya@example.com" },
  status: { name: "Active" },
  client: { name: "Northwind Traders" },
  project: { name: "Website build" },
  tags: ["copy", "web"],
  ...over,
});

async function* pages(...list: ExportSource[][]) {
  for (const page of list) yield page;
}

async function read(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const chunks: Buffer[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString("utf8");
}

describe("exportRecord", () => {
  it("has the twelve columns, dates as 2026-12-23, names for ids", () => {
    expect(EXPORT_COLUMNS).toHaveLength(12);
    expect(exportRecord(task({ priority: "HIGH", approvalState: "CHANGES_REQUESTED", visibility: "SHARED" }))).toEqual([
      "T-107",
      "Spring page",
      "Northwind Traders",
      "Website build",
      "Active",
      "Priya N.",
      "High",
      "2026-12-15",
      "2026-12-23",
      "Changes requested",
      "copy; web",
      "Shared",
    ]);
  });

  it("leaves a missing client, project, dates and tags empty, and names an owner by e-mail", () => {
    const row = exportRecord(
      task({ client: null, project: null, startDate: null, dueDate: null, tags: [], owner: { name: null, email: "a@b.in" } }),
    );
    expect(row.slice(2, 4)).toEqual(["", ""]);
    expect(row[5]).toBe("a@b.in");
    expect([row[7], row[8], row[10]]).toEqual(["", "", ""]);
  });

  it("names the files and the formats", () => {
    expect(exportFileName("csv", new Date("2026-12-18T10:00:00Z"))).toBe("tasks-2026-12-18.csv");
    expect(exportFileName("xlsx", new Date("2026-12-18T20:00:00Z"))).toBe("tasks-2026-12-19.xlsx");
    expect(parseExportFormat("xlsx")).toBe("xlsx");
    expect(parseExportFormat("pdf")).toBe("pdf");
    expect(parseExportFormat("docx")).toBeNull();
    expect(parseExportFormat(null)).toBeNull();
    expect(capNotice(7412)).toContain("first 5,000 of 7,412");
  });
});

const HOSTILE = ["=SUM(1+1) x", "+1 call", "-2 off", "@cmd", "\tTabbed", "\rReturn", "Plain, with comma", 'He said "hi"', "Line1\nLine2", "Zoë 日本語 🚀"];

describe("the CSV", () => {
  it("starts with a BOM once, and writes the header and every row", async () => {
    const text = await read(await csvStream(pages([task(), task({ number: 108 })], [task({ number: 109 })]), null));
    expect(text.startsWith("\uFEFFKey,Title,")).toBe(true);
    expect(text.indexOf("\uFEFF", 1)).toBe(-1);
    const rows = parseCsv(text.slice(1));
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => r[0])).toEqual(["Key", "T-107", "T-108", "T-109"]);
    expect(text.endsWith("\r\n")).toBe(true);
  });

  it("writes only a header for no tasks, and the notice as the last line of a capped file", async () => {
    expect(parseCsv((await read(await csvStream(pages(), null))).slice(1))).toHaveLength(1);
    const capped = parseCsv((await read(await csvStream(pages([task()]), capNotice(EXPORT_CAP + 1)))).slice(1));
    expect(capped).toHaveLength(3);
    expect(capped[2]).toEqual([capNotice(EXPORT_CAP + 1)]);
  });

  it("makes = + - @ tab and CR text, quotes, commas, newlines and unicode survive without a formula", async () => {
    const text = await read(await csvStream(pages(HOSTILE.map((title, i) => task({ number: i + 1, title }))), null));
    const rows = parseCsv(text.slice(1)).slice(1);
    const titles = rows.map((r) => r[1]);
    expect(titles).toEqual([
      "'=SUM(1+1) x",
      "'+1 call",
      "'-2 off",
      "'@cmd",
      "'\tTabbed",
      "'\rReturn",
      "Plain, with comma",
      'He said "hi"',
      "Line1\nLine2",
      "Zoë 日本語 🚀",
    ]);
    // Never a cell that begins a formula.
    for (const row of rows) for (const cell of row) expect(cell).not.toMatch(/^[=+\-@\t\r]/);
  });

  it("neutralises formulas in client, project, owner and tags too", async () => {
    const text = await read(
      await csvStream(
        pages([task({ client: { name: "=cmd|' /C calc'!A0" }, project: { name: "@SUM(A1)" }, owner: { name: "+1", email: "x@y.in" }, tags: ["-1"] })]),
        null,
      ),
    );
    const [, row] = parseCsv(text.slice(1));
    expect([row[2], row[3], row[5], row[10]]).toEqual(["'=cmd|' /C calc'!A0", "'@SUM(A1)", "'+1", "'-1"]);
  });
});

describe("the workbook", () => {
  it("is one sheet named Tasks with a frozen bold header and every cell a text cell, never a formula", async () => {
    const file = await xlsxBuffer(pages(HOSTILE.slice(0, 7).map((title, i) => task({ number: i + 1, title })), [task({ number: 50, title: "=1+1" })]), null);
    const parts = unzipText(file);
    const sheet = parts["xl/worksheets/sheet1.xml"];
    expect(sheet).toBeDefined();
    expect(sheet).not.toMatch(/<f[ >\/]/);
    for (const [name, xml] of Object.entries(parts)) expect(xml, name).not.toMatch(/<f[ >\/]/);
    expect(parts["xl/workbook.xml"]).toContain('name="Tasks"');
    expect(sheet).toContain("pane");
    // Every data cell is a shared-string cell.
    expect([...sheet.matchAll(/<c [^>]*>/g)].every((m) => /t="s"/.test(m[0]))).toBe(true);
    const strings = parts["xl/sharedStrings.xml"];
    expect(strings).toContain("'=SUM(1+1) x");
    expect(strings).toContain("'=1+1");
    expect(strings).not.toContain(">=SUM");
  });

  it("holds the header, the rows and the notice of a capped file", async () => {
    const file = await xlsxBuffer(pages([task(), task({ number: 2 })]), "Only the first 5,000 notice");
    const sheet = unzipText(file)["xl/worksheets/sheet1.xml"];
    expect(sheet.match(/<row /g)).toHaveLength(4);
    expect(unzipText(file)["xl/sharedStrings.xml"]).toContain("Only the first 5,000 notice");
  });

  it("drops characters XML cannot hold instead of making an unreadable file", async () => {
    const file = await xlsxBuffer(pages([task({ title: "bad\u0001char" })]), null);
    expect(unzipText(file)["xl/sharedStrings.xml"]).toContain("badchar");
  });
});

// E09 S79: the PDF holds every row once, pages break between rows.
describe("pdfBuffer (S79)", () => {
  it("draws every task once over several pages, ranges that join up", async () => {
    const list = Array.from({ length: 230 }, (_, i) =>
      task({ number: i + 1, title: i === 0 ? "=SUM(1+1) pricing" : `Task ${i + 1} ${"long ".repeat(i % 7)}` }),
    );
    const { pdfBuffer } = await import("../../src/server/export/write-pdf");
    const out = await pdfBuffer(pages(list.slice(0, 100), list.slice(100)), {
      exportedAt: "18 Dec 2026, 10:42",
      count: list.length,
      notice: null,
    });
    expect(out.file.subarray(0, 5).toString()).toBe("%PDF-");
    expect(out.rows).toBe(230);
    expect(out.ranges.length).toBeGreaterThan(2);
    expect(out.ranges[0].first).toBe(1);
    for (let i = 1; i < out.ranges.length; i++) {
      expect(out.ranges[i].first).toBe(out.ranges[i - 1].last + 1);
    }
    expect(out.ranges.at(-1)!.last).toBe(230);
    const pageCount = out.file.toString("latin1").match(/\/Type \/Page\b(?!s)/g)!.length;
    expect(pageCount).toBe(out.ranges.length);
  });

  it("makes a one-page file for an empty list and for a Unicode title", async () => {
    const { pdfBuffer } = await import("../../src/server/export/write-pdf");
    const empty = await pdfBuffer(pages(), { exportedAt: "x", count: 0, notice: null });
    expect(empty.rows).toBe(0);
    expect(empty.ranges).toHaveLength(1);
    const odd = await pdfBuffer(pages([task({ title: "Café \u0007 menu \ud800" })]), {
      exportedAt: "x",
      count: 1,
      notice: "Only the first 5,000 of 6,000 tasks are in this file.",
    });
    expect(odd.rows).toBe(1);
  });
});
