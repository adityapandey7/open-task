import { describe, expect, it } from "vitest";
import {
  CsvFormatError,
  detectDelimiter,
  neutraliseFormula,
  parseCsv,
  stripBom,
  writeCsv,
} from "../../src/lib/tabular";

describe("parseCsv", () => {
  it("reads records with CRLF, LF and a lone CR", () => {
    expect(parseCsv("a,b\r\n1,2\n3,4\r5,6")).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
      ["5", "6"],
    ]);
  });

  it("does not make an empty record of the last line break", () => {
    expect(parseCsv("a,b\r\n1,2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseCsv("")).toEqual([]);
  });

  it("keeps a blank line as a record with one empty field", () => {
    expect(parseCsv("a\n\nb\n")).toEqual([["a"], [""], ["b"]]);
  });

  it("reads quoted fields: commas, doubled quotes and line breaks inside", () => {
    expect(parseCsv('"a, b","say ""hi""","line1\r\nline2",plain')).toEqual([
      ["a, b", 'say "hi"', "line1\r\nline2", "plain"],
    ]);
  });

  it("reads empty fields and an empty quoted field", () => {
    expect(parseCsv('a,,"",d')).toEqual([["a", "", "", "d"]]);
    expect(parseCsv(",")).toEqual([["", ""]]);
  });

  it("takes a quote in the middle of a field as a character", () => {
    expect(parseCsv('5" pipe,x')).toEqual([['5" pipe', "x"]]);
  });

  it("refuses a quote that is never closed", () => {
    expect(() => parseCsv('a,"b\nc')).toThrow(CsvFormatError);
  });

  it("never evaluates: a formula is text", () => {
    expect(parseCsv("=1+1,@SUM(A1)\n")).toEqual([["=1+1", "@SUM(A1)"]]);
  });

  it("strips the byte order mark", () => {
    expect(stripBom("\uFEFFa,b")).toBe("a,b");
    expect(stripBom("a,b")).toBe("a,b");
  });

  it("finds the delimiter from the first record, outside quotes", () => {
    expect(detectDelimiter("a;b;c\n1;2;3")).toBe(";");
    expect(detectDelimiter("a\tb\tc\n")).toBe("\t");
    expect(detectDelimiter("a,b;c\n")).toBe(",");
    expect(detectDelimiter('"a;b;c",d\n')).toBe(",");
    expect(detectDelimiter("single\n")).toBe(",");
    expect(parseCsv("a;b\n1;2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
});

describe("writeCsv", () => {
  it("starts with a byte order mark and ends every record with CRLF", () => {
    const text = writeCsv([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(text).toBe("\uFEFFa,b\r\n1,2\r\n");
  });

  it("quotes what needs it (RFC 4180)", () => {
    expect(writeCsv([['a,b', 'say "hi"', "two\nlines", " padded"]])).toBe(
      '\uFEFF"a,b","say ""hi""","two\nlines"," padded"\r\n',
    );
  });

  it.each(["=1+1", "+1", "-1", "@SUM(A1)", "\tx", "\rx"])(
    "puts an apostrophe before the text cell %j",
    (cell) => {
      expect(neutraliseFormula(cell)).toBe(`'${cell}`);
      expect(writeCsv([[cell]]).slice(1)).toContain(`'${cell[0]}`);
    },
  );

  it("leaves other text, and numbers, alone", () => {
    expect(neutraliseFormula("plain = text")).toBe("plain = text");
    expect(neutraliseFormula("")).toBe("");
    expect(writeCsv([[-5, 3.5, null, undefined, "x"]])).toBe("\uFEFF-5,3.5,,,x\r\n");
  });

  it("reads back what it wrote, apart from the apostrophe", () => {
    const rows = [
      ["Task", "Note"],
      ['He said "go"', "a,b"],
      ["multi\r\nline", "=cmd|' /C calc'!A0"],
      ["Zoë", "日本語"],
    ];
    const back = parseCsv(stripBom(writeCsv(rows)));
    expect(back).toEqual([
      rows[0],
      rows[1],
      rows[2].map((cell, i) => (i === 1 ? `'${cell}` : cell)),
      rows[3],
    ]);
  });
});
