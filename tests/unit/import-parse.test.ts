import { describe, expect, it } from "vitest";
import { IMPORT_MAX_UNPACKED_BYTES } from "../../src/lib/import-file";
import { parseImportFile } from "../../src/server/import/parse-file";
import { inspectWorkbook, ZipRefused } from "../../src/server/import/zip-guard";
import { bigCsv, buildXlsx, buildZip, zipBomb } from "../support/import-fixtures";

const text = (content: string) => Buffer.from(content, "utf8");

async function failure(name: string, bytes: Buffer) {
  const parsed = await parseImportFile(name, bytes);
  if (parsed.ok) throw new Error("expected a refusal");
  return parsed.error;
}

async function table(name: string, bytes: Buffer) {
  const parsed = await parseImportFile(name, bytes);
  if (!parsed.ok) throw new Error(`refused: ${parsed.error.code}`);
  return parsed;
}

describe("a CSV", () => {
  it("is read with its headers, rows, encoding and separator", async () => {
    const parsed = await table(
      "tasks.csv",
      text("\uFEFFTask,Client\r\nDraft,Northwind\r\nShoot,Lumen\r\n"),
    );
    expect(parsed.kind).toBe("CSV");
    expect(parsed.table.headers).toEqual(["Task", "Client"]);
    expect(parsed.table.rows.map((r) => r.cells)).toEqual([
      ["Draft", "Northwind"],
      ["Shoot", "Lumen"],
    ]);
    expect(parsed.detail).toBe("UTF-8, comma separated");
    expect(parsed.sheet).toBeNull();
  });

  it("reads a semicolon file, and one in a single-byte code page", async () => {
    const parsed = await table("a.csv", Buffer.from("Task;Note\nCaf\xe9;ok\n", "latin1"));
    expect(parsed.detail).toBe("Windows-1252, semicolon separated");
    expect(parsed.table.rows[0].cells).toEqual(["Café", "ok"]);
  });

  it("keeps a formula as text", async () => {
    const parsed = await table("a.csv", text('Task\n"=HYPERLINK(""http://x"")"\n'));
    expect(parsed.table.rows[0].cells[0]).toBe('=HYPERLINK("http://x")');
  });

  it("allows exactly 5,000 rows and refuses 5,001 with the count", async () => {
    expect((await parseImportFile("a.csv", text(bigCsv(5000)))).ok).toBe(true);
    const error = await failure("a.csv", text(bigCsv(5001)));
    expect(error).toMatchObject({ code: "too-many-rows", rows: 5001 });
    expect(error.text).toContain("5,001 rows");
  });

  it("refuses 51 columns with the count", async () => {
    expect(await failure("a.csv", text(bigCsv(2, 51)))).toMatchObject({
      code: "too-many-columns",
      columns: 51,
    });
  });

  it("refuses a file with no bytes, no content or no data rows", async () => {
    expect(await failure("a.csv", Buffer.alloc(0))).toMatchObject({ code: "empty", size: 0 });
    expect(await failure("a.csv", text("\r\n  \r\n"))).toMatchObject({ code: "empty" });
    expect(await failure("a.csv", text("Task,Client\r\n"))).toMatchObject({ code: "no-rows" });
    expect(await failure("a.csv", text("\uFEFF"))).toMatchObject({ code: "empty" });
  });

  it("refuses binary content and a quote never closed as unreadable", async () => {
    expect(await failure("a.csv", Buffer.from([0x54, 0x00, 0x61, 0x01, 0x02]))).toMatchObject({
      code: "unreadable",
    });
    expect(await failure("a.csv", text('Task\n"open'))).toMatchObject({ code: "unreadable" });
  });

  it("refuses more than 5 MB", async () => {
    const error = await failure("a.csv", Buffer.alloc(5 * 1024 * 1024 + 1, 97));
    expect(error.code).toBe("too-large");
  });

  it("handles duplicate and blank headers", async () => {
    const parsed = await table("a.csv", text("Task,Task,,task\n1,2,3,4\n"));
    expect(parsed.table.headers).toEqual(["Task", "Task (2)", "Column C", "task (3)"]);
  });
});

describe("content, not the name", () => {
  it("refuses a PDF, an image or a ZIP under a .csv name, naming what it is", async () => {
    expect((await failure("x.csv", text("%PDF-1.7 hello"))).text).toContain("x.csv is a PDF");
    expect((await failure("x.csv", Buffer.from("\x89PNG\r\n\x1a\nabc", "latin1"))).code).toBe(
      "wrong-type",
    );
    expect((await failure("x.csv", buildXlsx([{ name: "T", rows: [["a"], ["b"]] }]))).code).toBe(
      "wrong-type",
    );
  });

  it("refuses other extensions, an .xls and no extension at all", async () => {
    expect((await failure("brand.pdf", text("%PDF-1.7"))).text).toContain("brand.pdf is a PDF");
    expect((await failure("old.xls", Buffer.from("\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1x", "latin1"))).code).toBe(
      "wrong-type",
    );
    expect((await failure("notes.txt", text("Task\na"))).text).toContain("is a .txt file");
    expect((await failure("README", text("Task\na"))).text).toContain("a file with no type");
  });

  it("refuses text under an .xlsx name as unreadable, and an old container as protected", async () => {
    expect((await failure("a.xlsx", text("Task,Client\n1,2"))).code).toBe("unreadable");
    expect(
      (await failure("a.xlsx", Buffer.from("\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1xxxx", "latin1"))).code,
    ).toBe("protected");
  });
});

describe("an .xlsx", () => {
  it("is read from its first sheet; the others are only named", async () => {
    const parsed = await table(
      "plan.xlsx",
      buildXlsx([
        { name: "Tasks", rows: [["Task", "Due"], ["Draft", "2027-01-15"], ["Shoot", null]] },
        { name: "Archive", rows: [["Old"], ["x"]] },
        { name: "R&D <notes>", rows: [["Z"]] },
      ]),
    );
    expect(parsed.kind).toBe("XLSX");
    expect(parsed.sheet).toEqual({ name: "Tasks", others: ["Archive", "R&D <notes>"] });
    expect(parsed.table.headers).toEqual(["Task", "Due"]);
    expect(parsed.table.rows.map((r) => r.cells)).toEqual([
      ["Draft", "2027-01-15"],
      ["Shoot", ""],
    ]);
  });

  it("reads the value stored with a formula and never runs it", async () => {
    const parsed = await table(
      "f.xlsx",
      buildXlsx([
        {
          name: "Tasks",
          rows: [
            ["Task", "Total", "Text"],
            ["a", { formula: "1+1", value: 7 }, { formula: 'HYPERLINK("http://evil","x")', value: "stored" }],
          ],
        },
      ]),
    );
    // 7, not 2: the stored value is what is read.
    expect(parsed.table.rows[0].cells).toEqual(["a", "7", "stored"]);
  });

  it("keeps numbers as written and turns dates and booleans into text", async () => {
    const parsed = await table(
      "n.xlsx",
      buildXlsx([
        {
          name: "T",
          rows: [["Task", "N", "Date", "Flag"], ["a", 0.1, { serial: 46037 }, true]],
        },
      ]),
    );
    expect(parsed.table.rows[0].cells).toEqual(["a", "0.1", "2026-01-15", "TRUE"]);
  });

  it("refuses 5,001 rows and 51 columns with the real counts", async () => {
    const rows = [["Task"], ...Array.from({ length: 5001 }, (_, i) => [`t${i}`])];
    expect(await failure("a.xlsx", buildXlsx([{ name: "T", rows }]))).toMatchObject({
      code: "too-many-rows",
      rows: 5001,
    });
    const wide = [Array.from({ length: 51 }, (_, i) => `H${i}`), Array.from({ length: 51 }, () => "v")];
    expect(await failure("a.xlsx", buildXlsx([{ name: "T", rows: wide }]))).toMatchObject({
      code: "too-many-columns",
      columns: 51,
    });
  });

  it("refuses a header with no data rows, and a sheet with nothing", async () => {
    expect((await failure("a.xlsx", buildXlsx([{ name: "T", rows: [["Task"]] }]))).code).toBe("no-rows");
    expect((await failure("a.xlsx", buildXlsx([{ name: "T", rows: [] }]))).code).toBe("empty");
  });

  it("refuses a zip bomb by what it unpacks to, however small the file", async () => {
    const bomb = zipBomb(IMPORT_MAX_UNPACKED_BYTES + 1);
    expect(bomb.length).toBeLessThan(200 * 1024);
    expect((await failure("a.xlsx", bomb)).code).toBe("expands");
    // Just under the cap is read.
    expect((await parseImportFile("a.xlsx", zipBomb(1024 * 1024))).ok).toBe(true);
  });

  it("refuses an entry whose written size lies", async () => {
    const lying = zipBomb(IMPORT_MAX_UNPACKED_BYTES + 10);
    // Claim a size of 1 byte for every entry in the central directory.
    let at = lying.readUInt32LE(lying.length - 22 + 16);
    while (lying.readUInt32LE(at) === 0x02014b50) {
      lying.writeUInt32LE(1, at + 24);
      at += 46 + lying.readUInt16LE(at + 28) + lying.readUInt16LE(at + 30) + lying.readUInt16LE(at + 32);
    }
    expect((await failure("a.xlsx", lying)).code).toBe("expands");
  });

  it("refuses cells that reach far out, as that would be allocated in full", async () => {
    const sheet = `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>x</t></is></c></row><row r="900000"><c r="XFD900000"><v>1</v></c></row></sheetData></worksheet>`;
    const bytes = buildXlsx([{ name: "T", rows: [] }], [
      { name: "xl/worksheets/sheet1.xml", data: sheet },
    ]);
    const facts = inspectWorkbook(bytes, IMPORT_MAX_UNPACKED_BYTES);
    expect(facts.maxColumn).toBe(16384);
    expect(facts.maxRow).toBe(900000);
    expect((await failure("a.xlsx", bytes)).code).toBe("expands");
  });

  it("refuses damaged files as unreadable, and a workbook that is not one", async () => {
    const good = buildXlsx([{ name: "T", rows: [["Task"], ["a"]] }]);
    expect((await failure("a.xlsx", good.subarray(0, good.length - 40))).code).toBe("unreadable");
    expect((await failure("a.xlsx", Buffer.concat([good.subarray(0, 60), Buffer.alloc(80, 1)]))).code).toBe(
      "unreadable",
    );
    // A ZIP that is not a workbook (no workbook.xml).
    expect((await failure("a.xlsx", buildZip([{ name: "hello.txt", data: "hi" }]))).code).toBe(
      "unreadable",
    );
  });

  it("refuses an encrypted entry as protected", () => {
    const zip = buildXlsx([{ name: "T", rows: [["a"], ["b"]] }]);
    const at = zip.readUInt32LE(zip.length - 22 + 16);
    zip.writeUInt16LE(1, at + 8);
    expect(() => inspectWorkbook(zip, IMPORT_MAX_UNPACKED_BYTES)).toThrow(ZipRefused);
    try {
      inspectWorkbook(zip, IMPORT_MAX_UNPACKED_BYTES);
    } catch (error) {
      expect((error as ZipRefused).failure).toBe("protected");
    }
  });
});
