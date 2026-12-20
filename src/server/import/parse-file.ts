// An uploaded file's bytes -> a table of text, or the reason it cannot be one
// (E09 S74). The kind is decided by the content, not by trusting the name; a
// formula is read as the value last stored with it and never run.
import { readSheet } from "read-excel-file/node";
import {
  IMPORT_MAX_BYTES,
  IMPORT_MAX_UNPACKED_BYTES,
  SNIFFED_NAMES,
  extensionOf,
  importError,
  kindOfName,
  shapeTable,
  sniffKind,
  type ImportError,
  type ImportFileKind,
  type ImportTable,
} from "../../lib/import-file";
import {
  CsvFormatError,
  detectDelimiter,
  parseCsv,
  stripBom,
  type Delimiter,
} from "../../lib/tabular";
import { inspectWorkbook, sheetNames, ZipRefused } from "./zip-guard";

export type ParsedFile =
  | {
      ok: true;
      kind: ImportFileKind;
      table: ImportTable;
      detail: string | null;
      sheet: { name: string; others: string[] } | null;
    }
  | { ok: false; error: ImportError };

const DELIMITER_NAMES: Record<Delimiter, string> = {
  ",": "comma separated",
  ";": "semicolon separated",
  "\t": "tab separated",
};

// Control bytes that no text file holds. Tab, line feed, form feed and carriage
// return are text.
function looksBinary(bytes: Buffer): boolean {
  for (const byte of bytes) {
    if (byte < 32 && byte !== 9 && byte !== 10 && byte !== 12 && byte !== 13) {
      return true;
    }
  }
  return false;
}

// The reader pads every row out to its widest cell, so rows times columns is
// what it allocates: 5,000 rows of 50 columns is 250,000.
const MAX_REACH = 10_000_000;

/** A workbook cell as the text a person sees. */
function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    const iso = value.toISOString();
    return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
  }
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return String(value);
}

function refused(
  code: Parameters<typeof importError>[0],
  name: string,
  facts?: Parameters<typeof importError>[2],
): ParsedFile {
  return { ok: false, error: importError(code, name, facts) };
}

function fromShape(
  shaped: ReturnType<typeof shapeTable>,
  name: string,
  size: number,
): ParsedFile | ImportTable {
  if (shaped.ok) return shaped.table;
  return refused(shaped.code, name, {
    rows: shaped.rows,
    columns: shaped.columns,
    size,
  });
}

function parseCsvFile(name: string, bytes: Buffer): ParsedFile {
  if (looksBinary(bytes)) return refused("unreadable", name);
  let encoding = "UTF-8";
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Excel on Windows writes CSV in a single-byte code page.
    encoding = "Windows-1252";
    text = new TextDecoder("windows-1252").decode(bytes);
  }
  text = stripBom(text);
  const delimiter = detectDelimiter(text);
  let cells: string[][];
  try {
    cells = parseCsv(text, delimiter);
  } catch (error) {
    if (error instanceof CsvFormatError) return refused("unreadable", name);
    throw error;
  }
  const table = fromShape(shapeTable(cells), name, bytes.length);
  if ("ok" in table) return table;
  return {
    ok: true,
    kind: "CSV",
    table,
    detail: `${encoding}, ${DELIMITER_NAMES[delimiter]}`,
    sheet: null,
  };
}

async function parseWorkbook(name: string, bytes: Buffer): Promise<ParsedFile> {
  let facts;
  try {
    facts = inspectWorkbook(bytes, IMPORT_MAX_UNPACKED_BYTES);
  } catch (error) {
    if (error instanceof ZipRefused) {
      return refused(
        error.failure === "corrupt" ? "unreadable" : error.failure === "expands" ? "expands" : "protected",
        name,
      );
    }
    throw error;
  }
  const names = sheetNames(facts.workbookXml);
  if (names.length === 0) return refused("unreadable", name);
  // How far the cells reach decides how much the reader would allocate.
  if (facts.maxRow * facts.maxColumn > MAX_REACH) {
    return refused("expands", name);
  }
  let rows: unknown[][];
  try {
    rows = await readSheet(bytes, 1, {
      worker: false,
      // Numbers stay as written in the file: no rounding, no formatting.
      parseNumber: (text: string) => text,
    });
  } catch {
    return refused("unreadable", name);
  }
  const table = fromShape(
    shapeTable(rows.map((row) => row.map(cellText))),
    name,
    bytes.length,
  );
  if ("ok" in table) return table;
  return {
    ok: true,
    kind: "XLSX",
    table,
    detail: null,
    sheet: { name: names[0], others: names.slice(1) },
  };
}

/**
 * What a file is, by its content. `bytes` is the whole file, which the caller
 * has already held to IMPORT_MAX_BYTES.
 */
export async function parseImportFile(
  name: string,
  bytes: Buffer,
): Promise<ParsedFile> {
  if (bytes.length === 0) return refused("empty", name, { size: 0 });
  if (bytes.length > IMPORT_MAX_BYTES) {
    return refused("too-large", name, { size: bytes.length });
  }
  const sniffed = sniffKind(bytes.subarray(0, 16));
  const kind = kindOfName(name);
  const is = (what: Exclude<typeof sniffed, "other">) => SNIFFED_NAMES[what];
  if (kind === null) {
    const extension = extensionOf(name);
    return refused("wrong-type", name, {
      is:
        sniffed !== "other"
          ? is(sniffed)
          : extension
            ? `a .${extension} file`
            : "a file with no type",
    });
  }
  if (kind === "CSV") {
    // Any other kind of file under a .csv name is not a CSV.
    return sniffed === "other"
      ? parseCsvFile(name, bytes)
      : refused("wrong-type", name, { is: is(sniffed) });
  }
  if (sniffed === "zip") return parseWorkbook(name, bytes);
  // An encrypted workbook is stored in the old container.
  if (sniffed === "ole") return refused("protected", name);
  if (sniffed !== "other") {
    return refused("wrong-type", name, { is: is(sniffed) });
  }
  return refused("unreadable", name);
}
