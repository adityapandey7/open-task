import { describe, expect, it } from "vitest";
import {
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_ROWS,
  cleanImportName,
  columnLetters,
  headerNames,
  importError,
  kindOfName,
  shapeTable,
  sniffKind,
} from "../../src/lib/import-file";

const grid = (rows: number, columns: number) => [
  Array.from({ length: columns }, (_, c) => `H${c}`),
  ...Array.from({ length: rows }, (_, r) =>
    Array.from({ length: columns }, (_, c) => `v${r}-${c}`),
  ),
];

describe("shapeTable", () => {
  it("takes the first row as headers and numbers the rows under it", () => {
    const shaped = shapeTable([
      ["Task", "Client"],
      ["A", "X"],
      ["B", "Y"],
    ]);
    expect(shaped).toEqual({
      ok: true,
      table: {
        headers: ["Task", "Client"],
        columnCount: 2,
        rows: [
          { rowNumber: 1, cells: ["A", "X"] },
          { rowNumber: 2, cells: ["B", "Y"] },
        ],
      },
    });
  });

  it("skips blank rows before the header, between rows and at the end, keeping the numbers", () => {
    const shaped = shapeTable([[], ["", " "], ["T"], ["a"], [""], ["b"], []]);
    expect(shaped.ok && shaped.table.rows).toEqual([
      { rowNumber: 1, cells: ["a"] },
      { rowNumber: 3, cells: ["b"] },
    ]);
  });

  it("trims cells, drops NUL and turns numbers and nulls into text", () => {
    const shaped = shapeTable([[" T ", null], ["  a\u0000b ", 12.5]]);
    expect(shaped.ok && shaped.table.headers).toEqual(["T", "Column B"]);
    expect(shaped.ok && shaped.table.rows[0].cells).toEqual(["ab", "12.5"]);
  });

  it("pads short rows and widens for a row wider than the header", () => {
    const shaped = shapeTable([["A"], ["1", "2", "3"], ["4"]]);
    expect(shaped.ok && shaped.table.headers).toEqual(["A", "Column B", "Column C"]);
    expect(shaped.ok && shaped.table.rows.map((r) => r.cells)).toEqual([
      ["1", "2", "3"],
      ["4", "", ""],
    ]);
  });

  it("does not count trailing empty columns", () => {
    const shaped = shapeTable([["A", "B", "", ""], ["1", "2", "", ""]]);
    expect(shaped.ok && shaped.table.columnCount).toBe(2);
  });

  it("says that a file with nothing in it is empty", () => {
    expect(shapeTable([])).toEqual({ ok: false, code: "empty" });
    expect(shapeTable([[""], [" ", ""]])).toEqual({ ok: false, code: "empty" });
  });

  it("says that a header row alone has no data rows", () => {
    expect(shapeTable([["Task", "Client"]])).toEqual({ ok: false, code: "no-rows" });
    expect(shapeTable([["Task"], [""], []])).toEqual({ ok: false, code: "no-rows" });
  });

  it("allows 5,000 rows and 50 columns, and refuses one more of either with the real count", () => {
    expect(shapeTable(grid(IMPORT_MAX_ROWS, IMPORT_MAX_COLUMNS)).ok).toBe(true);
    expect(shapeTable(grid(IMPORT_MAX_ROWS + 1, 3))).toEqual({
      ok: false,
      code: "too-many-rows",
      rows: IMPORT_MAX_ROWS + 1,
      columns: 3,
    });
    expect(shapeTable(grid(2, IMPORT_MAX_COLUMNS + 1))).toEqual({
      ok: false,
      code: "too-many-columns",
      columns: IMPORT_MAX_COLUMNS + 1,
    });
  });
});

describe("headerNames", () => {
  it("names blank headers by position and tells duplicates apart, whatever their case", () => {
    expect(headerNames(["Task", "", "task", "Task", "", "Task (2)"])).toEqual([
      "Task",
      "Column B",
      "task (2)",
      "Task (3)",
      "Column E",
      "Task (2) (2)",
    ]);
  });

  it("names columns A to Z, AA and on", () => {
    expect([1, 26, 27, 52, 53, 702, 703].map(columnLetters)).toEqual([
      "A",
      "Z",
      "AA",
      "AZ",
      "BA",
      "ZZ",
      "AAA",
    ]);
  });
});

describe("file names and kinds", () => {
  it("allows .csv and .xlsx in any case, and nothing else", () => {
    expect(kindOfName("a.csv")).toBe("CSV");
    expect(kindOfName("A.XLSX")).toBe("XLSX");
    for (const name of ["a.xls", "a.pdf", "a", "a.csv.exe", "a.xlsm", ".csv.bak"]) {
      expect(kindOfName(name)).toBeNull();
    }
  });

  it("cleans a name: no path, no control or direction characters, not empty or long", () => {
    expect(cleanImportName("C:\\Users\\x\\tasks.csv")).toBe("tasks.csv");
    expect(cleanImportName("../../etc/passwd.csv")).toBe("passwd.csv");
    expect(cleanImportName("a\u202eb\u0000c.csv")).toBe("abc.csv");
    expect(cleanImportName("   ")).toBeNull();
    expect(cleanImportName("x".repeat(201))).toBeNull();
    expect(cleanImportName(42)).toBeNull();
  });

  it("tells a renamed file by its first bytes", () => {
    const bytes = (text: string) => Buffer.from(text, "latin1");
    expect(sniffKind(bytes("PK\x03\x04rest"))).toBe("zip");
    expect(sniffKind(bytes("%PDF-1.7"))).toBe("pdf");
    expect(sniffKind(bytes("\x89PNG\r\n\x1a\n"))).toBe("png");
    expect(sniffKind(bytes("\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"))).toBe("ole");
    expect(sniffKind(bytes("Task,Client"))).toBe("other");
    expect(sniffKind(bytes(""))).toBe("other");
  });
});

describe("messages", () => {
  it("gives the real size, rows and columns", () => {
    expect(importError("too-large", "big.xlsx", { size: 8.4 * 1024 * 1024 }).text).toContain(
      "big.xlsx is 8.4 MB. The limit is 5 MB.",
    );
    expect(importError("too-many-rows", "all.csv", { rows: 7380 }).text).toContain(
      "has 7,380 rows",
    );
    expect(importError("too-many-columns", "w.xlsx", { columns: 73 }).text).toContain(
      "has 73 columns. The limit is 50",
    );
  });

  it("says which kind of empty it is, and what a wrong type really is", () => {
    expect(importError("empty", "n.csv", { size: 0 }).text).toBe("n.csv is 0 bytes.");
    expect(importError("empty", "n.csv", { size: 3 }).text).toContain("has nothing in it");
    expect(importError("no-rows", "n.csv").title).toBe("This file has no tasks in it.");
    expect(importError("wrong-type", "a.pdf", { is: "a PDF" }).text).toContain(
      "a.pdf is a PDF. Import accepts .csv and .xlsx files.",
    );
  });

  it("never shows technical detail for an unreadable file", () => {
    const { text } = importError("unreadable", "x.xlsx");
    expect(text).not.toMatch(/error|exception|zip|stack/i);
  });
});
