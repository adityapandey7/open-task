import { describe, expect, it } from "vitest";
import {
  parseSheetLink,
  sheetError,
  sheetErrorFor,
  sheetExportUrl,
  sheetLabel,
} from "../../src/lib/google-sheets";

const ID = "1BxiMVs0XRA5nFMdKvBdBZjgmUpVa7TvB2q9HwPcEfGh";

describe("parseSheetLink: what is accepted", () => {
  it.each([
    [`https://docs.google.com/spreadsheets/d/${ID}/edit?usp=sharing`, null],
    [`https://docs.google.com/spreadsheets/d/${ID}/edit`, null],
    [`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`, "0"],
    [`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=1234567#gid=1234567`, "1234567"],
    [`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=42`, "42"],
    [`https://docs.google.com/spreadsheets/d/${ID}`, null],
    [`https://docs.google.com/spreadsheets/d/${ID}/`, null],
    [`https://docs.google.com/spreadsheets/u/0/d/${ID}/edit`, null],
    [`  https://docs.google.com/spreadsheets/d/${ID}/view  `, null],
    [`HTTPS://DOCS.GOOGLE.COM/spreadsheets/d/${ID}/edit`, null],
  ])("%s", (link, gid) => {
    expect(parseSheetLink(link)).toEqual({ ok: true, id: ID, gid });
  });
});

describe("parseSheetLink: what is refused", () => {
  const bad = (link: unknown) => {
    const result = parseSheetLink(link);
    expect(result.ok).toBe(false);
    return result.ok ? null : result.problem;
  };

  it("an empty or missing value", () => {
    expect(bad("")).toBe("empty-input");
    expect(bad("   \n ")).toBe("empty-input");
    expect(bad(undefined)).toBe("empty-input");
    expect(bad(null)).toBe("empty-input");
    expect(bad(42)).toBe("empty-input");
  });

  it("text that is not a link", () => {
    expect(bad("my tasks sheet")).toBe("not-a-link");
    expect(bad("docs.google.com/spreadsheets/d/" + ID)).toBe("not-a-link");
    expect(bad("javascript:alert(1)")).toBe("not-a-link");
    expect(bad("file:///etc/passwd")).toBe("not-a-link");
    expect(bad("ftp://docs.google.com/spreadsheets/d/" + ID)).toBe("not-a-link");
    expect(bad("https://docs.google.com/spreadsheets/d/" + ID + "\u0000")).toBe("not-a-link");
    expect(bad("https://x.com/" + "a".repeat(2_100))).toBe("not-a-link");
  });

  it("other hosts, look-alikes, IP addresses and Google's other hosts", () => {
    for (const host of [
      "example.com",
      "docs.google.com.evil.com",
      "evil.com/docs.google.com",
      "docs.google.com.",
      "evildocs.google.com",
      "sub.docs.google.com",
      "drive.google.com",
      "sheets.google.com",
      "google.com",
      "docs-google.com",
      "docs.google.co",
      "127.0.0.1",
      "169.254.169.254",
      "[::1]",
      "localhost",
      "2130706433",
      "0x7f.0.0.1",
    ]) {
      expect(bad(`https://${host}/spreadsheets/d/${ID}/edit`), host).toBe("not-sheets");
    }
  });

  it("http, user information, a port, and tricks with the authority", () => {
    expect(bad(`http://docs.google.com/spreadsheets/d/${ID}/edit`)).toBe("not-sheets");
    expect(bad(`https://user@docs.google.com/spreadsheets/d/${ID}/edit`)).toBe("not-sheets");
    expect(bad(`https://user:pass@docs.google.com/spreadsheets/d/${ID}/edit`)).toBe("not-sheets");
    expect(bad(`https://docs.google.com@evil.com/spreadsheets/d/${ID}/edit`)).toBe("not-sheets");
    expect(bad(`https://docs.google.com:8080/spreadsheets/d/${ID}/edit`)).toBe("not-sheets");
    // Written ":443" would be dropped by the parser, so the written form is checked.
    expect(bad(`https://docs.google.com:443/spreadsheets/d/${ID}/edit`)).toBe("not-sheets");
    expect(bad(`https://docs.google.com\\@evil.com/spreadsheets/d/${ID}/edit`)).toBe("not-sheets");
    expect(bad(`https://evil.com\\.docs.google.com/spreadsheets/d/${ID}/edit`)).toBe("not-sheets");
  });

  it("paths that are not a sheet, and ids that cannot be one", () => {
    expect(bad("https://docs.google.com/")).toBe("not-sheets");
    expect(bad("https://docs.google.com/spreadsheets/")).toBe("not-sheets");
    expect(bad("https://docs.google.com/spreadsheets/d/")).toBe("not-sheets");
    expect(bad("https://docs.google.com/spreadsheets/d/e/2PACX-1vTpublished/pubhtml")).toBe("not-sheets");
    expect(bad(`https://docs.google.com/spreadsheets/d/${ID}/edit/extra`)).toBe("not-sheets");
    expect(bad(`https://docs.google.com/spreadsheets/d/${ID}/../../document/d/${ID}`)).toBe("not-sheets");
    expect(bad(`https://docs.google.com/spreadsheets/d/${ID}%2f..%2fx/edit`)).toBe("not-sheets");
    expect(bad(`https://docs.google.com/spreadsheets/d/${ID}.csv`)).toBe("not-sheets");
    expect(bad(`https://docs.google.com/spreadsheets/d/short/edit`)).toBe("not-sheets");
    expect(bad(`https://docs.google.com/spreadsheets/d/${"a".repeat(101)}/edit`)).toBe("not-sheets");
    expect(bad(`https://docs.google.com/spreadsheets/d/${"a".repeat(5000)}/edit`)).toBe("not-a-link");
    expect(bad(`https://docs.google.com/spreadsheets/d/${ID.slice(0, 10)}%0a${ID.slice(10)}/edit`)).toBe("not-sheets");
    expect(bad(`https://docs.google.com/spreadsheet/d/${ID}/edit`)).toBe("not-sheets");
    expect(bad(`https://docs.google.com/forms/d/${ID}/edit`)).toBe("is-doc");
  });

  it("a Google Doc is named as one", () => {
    expect(bad(`https://docs.google.com/document/d/${ID}/edit`)).toBe("is-doc");
    expect(bad(`https://docs.google.com/presentation/d/${ID}/edit`)).toBe("is-doc");
  });

  it("a tab number that is not digits is refused, not guessed", () => {
    expect(bad(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=abc`)).toBe("bad-gid");
    expect(bad(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=1%26x`)).toBe("bad-gid");
    expect(bad(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=${"9".repeat(16)}`)).toBe("bad-gid");
    expect(bad(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=`)).toBe("bad-gid");
  });
});

describe("sheetExportUrl", () => {
  it("is built from the id alone, with the tab number when there is one", () => {
    expect(sheetExportUrl(ID, null)).toBe(
      `https://docs.google.com/spreadsheets/d/${ID}/export?format=csv`,
    );
    expect(sheetExportUrl(ID, "123")).toBe(
      `https://docs.google.com/spreadsheets/d/${ID}/export?format=csv&gid=123`,
    );
  });

  it("refuses an id or a tab number that was not validated", () => {
    expect(() => sheetExportUrl("../x", null)).toThrow();
    expect(() => sheetExportUrl(`${ID}/..`, null)).toThrow();
    expect(() => sheetExportUrl(ID, "1&x=2")).toThrow();
    expect(() => sheetExportUrl("a".repeat(101), null)).toThrow();
  });

  it("whatever the link had, the address has one fixed host and shape", () => {
    const parsed = parseSheetLink(
      `https://docs.google.com/spreadsheets/d/${ID}/edit?usp=sharing&x=http://evil.com#gid=9`,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const url = new URL(sheetExportUrl(parsed.id, parsed.gid));
    expect(url.origin).toBe("https://docs.google.com");
    expect([...url.searchParams.keys()]).toEqual(["format", "gid"]);
  });
});

describe("wording", () => {
  it("names the sheet by its id, never by anything typed", () => {
    expect(sheetLabel(ID)).toBe(`Google Sheet ${ID}`);
  });

  it("field problems sit under the field, the others are alerts", () => {
    for (const code of ["empty-input", "not-a-link", "not-sheets", "is-doc", "bad-gid"] as const) {
      expect(sheetError(code).field, code).toBe(true);
    }
    for (const code of ["private", "not-found", "timeout", "unavailable", "no-rows"] as const) {
      expect(sheetError(code).field, code).toBe(false);
    }
  });

  it("the real counts are in the messages", () => {
    expect(sheetErrorFor("too-many-rows", { rows: 9420 }).text).toContain("9,420 rows");
    expect(sheetErrorFor("too-many-columns", { columns: 73 }).text).toContain("73 columns");
    expect(sheetErrorFor("too-large", { size: 7.2 * 1024 * 1024 }).text).toContain("7.2 MB");
    expect(sheetErrorFor("wrong-type").code).toBe("unreadable");
    expect(sheetErrorFor("protected").code).toBe("unreadable");
  });
});
