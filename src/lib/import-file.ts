// What an import file may be, and how its cells become a table of text with
// headers (E09 S74). The same rules and wording serve the page and the server.
// Pure: no I/O.

export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 5_000;
export const IMPORT_MAX_COLUMNS = 50;
/** What an .xlsx may hold once unpacked (a zip bomb is small and huge). */
export const IMPORT_MAX_UNPACKED_BYTES = 50 * 1024 * 1024;
/** The rows the page shows after a good upload. */
export const IMPORT_PREVIEW_ROWS = 5;
export const IMPORT_FILE_NAME_MAX = 200;

export type ImportFileKind = "CSV" | "XLSX";

/** One data row, as the text of its cells. */
export interface ImportRowData {
  /** 1 for the first data row under the header; blank rows are skipped, so numbers can skip. */
  rowNumber: number;
  cells: string[];
}

export interface ImportTable {
  headers: string[];
  rows: ImportRowData[];
  columnCount: number;
}

export type ImportErrorCode =
  | "wrong-type"
  | "too-large"
  | "too-many-rows"
  | "too-many-columns"
  | "no-rows"
  | "empty"
  | "unreadable"
  | "protected"
  | "expands";

/** A refusal, as the page shows it: a heading and the reason, with the facts that were found. */
export interface ImportError {
  code: ImportErrorCode;
  title: string;
  text: string;
  /** Only where known: shown beside the file name. */
  size?: number;
  rows?: number;
  columns?: number;
}

/** "184 KB", "8.4 MB", "5 MB" (no ".0"). */
export const fileSize = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`
    : bytes >= 1024
      ? `${Math.round(bytes / 1024)} KB`
      : `${bytes} bytes`;

const count = new Intl.NumberFormat("en-US");

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

/** The file kind that a name allows, or null. */
export function kindOfName(name: string): ImportFileKind | null {
  const extension = extensionOf(name);
  return extension === "csv" ? "CSV" : extension === "xlsx" ? "XLSX" : null;
}

/** A file name safe to store and show: no path, no control characters. */
export function cleanImportName(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const base = input.split(/[/\\]/).pop() ?? "";
  const clean = base
    .toWellFormed()
    .replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, "")
    .trim();
  return clean === "" || clean.length > IMPORT_FILE_NAME_MAX ? null : clean;
}

const WRONG_TYPE_HINT =
  "Import accepts .csv and .xlsx files. If your data is in an older .xls file or in Numbers, save or export it as CSV or .xlsx first.";

export function importError(
  code: ImportErrorCode,
  name: string,
  facts: {
    size?: number;
    rows?: number;
    columns?: number;
    /** What the content is, for a wrong type: "a PDF". */
    is?: string;
  } = {},
): ImportError {
  const { is, ...shown } = facts;
  const base = { code, ...shown };
  switch (code) {
    case "wrong-type":
      return {
        ...base,
        title: "This file type is not supported.",
        text: `${name} is ${is ?? "not a CSV or Excel file"}. ${WRONG_TYPE_HINT}`,
      };
    case "too-large":
      return {
        ...base,
        title: "This file is too large.",
        text: `${name} is ${fileSize(facts.size ?? 0)}. The limit is ${fileSize(IMPORT_MAX_BYTES)}. Remove columns you do not need, or split the file (for example one file per client), then upload again.`,
      };
    case "too-many-rows":
      return {
        ...base,
        title: "This file has too many rows.",
        text: `${name} has ${count.format(facts.rows ?? 0)} rows. You can import up to ${count.format(IMPORT_MAX_ROWS)} at a time. Split the file into two and import them one after the other.`,
      };
    case "too-many-columns":
      return {
        ...base,
        title: "This file has too many columns.",
        text: `${name} has ${count.format(facts.columns ?? 0)} columns. The limit is ${IMPORT_MAX_COLUMNS}. Remove the columns you do not need and upload again.`,
      };
    case "no-rows":
      return {
        ...base,
        title: "This file has no tasks in it.",
        text: `${name} has a header row but no data rows. Add at least one row of data and upload again.`,
      };
    case "empty":
      return {
        ...base,
        title: "This file is empty.",
        text:
          facts.size === 0
            ? `${name} is 0 bytes.`
            : `${name} has nothing in it. Add a header row and at least one row of data, then upload again.`,
      };
    case "protected":
      return {
        ...base,
        title: "We could not read this file.",
        text: `${name} is password protected, or saved in an older Excel format. Remove the password in Excel, save a copy as .xlsx, and upload that copy.`,
      };
    case "expands":
      return {
        ...base,
        title: "This file expands to more data than we can read.",
        text: "The file is small, but its contents are far larger once opened. Save a plain copy of the data and upload that.",
      };
    case "unreadable":
      return {
        ...base,
        title: "We could not read this file.",
        text: "It may be damaged, or it may not be a real CSV or Excel file. Open it in a spreadsheet app, save it again as CSV or .xlsx, and upload the new copy.",
      };
  }
}

const normal = (cell: unknown): string =>
  String(cell ?? "")
    .toWellFormed()
    .replace(/\u0000/g, "")
    .trim();

const blank = (row: readonly string[]) => row.every((cell) => cell === "");

/** "A" for column 1, "AA" for 27. */
export function columnLetters(position: number): string {
  let letters = "";
  for (let n = position; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

/**
 * Names for the columns: a blank header becomes "Column C" (C being its
 * position); a repeated one (whatever its case) gets " (2)", " (3)", so that
 * every header is different and the mapping step can tell them apart.
 */
export function headerNames(raw: readonly string[]): string[] {
  const taken = new Set<string>();
  return raw.map((header, index) => {
    const base = header === "" ? `Column ${columnLetters(index + 1)}` : header;
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) {
      name = `${base} (${n})`;
    }
    taken.add(name.toLowerCase());
    return name;
  });
}

export type Shaped =
  | { ok: true; table: ImportTable }
  | { ok: false; code: ImportErrorCode; rows?: number; columns?: number };

/**
 * Cells as the first sheet or the CSV gave them -> headers and rows. Every cell
 * is trimmed text; blank rows before the header, between rows and at the end
 * are dropped; the first other row is the header; trailing empty columns do
 * not count. Over the limits, or with no data rows, it says which.
 */
export function shapeTable(input: readonly (readonly unknown[])[]): Shaped {
  const lines = input.map((row) => {
    const cells = row.map(normal);
    while (cells.length > 0 && cells[cells.length - 1] === "") cells.pop();
    return cells;
  });
  const headerLine = lines.findIndex((row) => !blank(row));
  if (headerLine < 0) return { ok: false, code: "empty" };
  const data: ImportRowData[] = [];
  let columns = lines[headerLine].length;
  for (let i = headerLine + 1; i < lines.length; i += 1) {
    if (blank(lines[i])) continue;
    columns = Math.max(columns, lines[i].length);
    data.push({ rowNumber: i - headerLine, cells: lines[i] });
  }
  if (columns > IMPORT_MAX_COLUMNS) {
    return { ok: false, code: "too-many-columns", columns };
  }
  if (data.length === 0) return { ok: false, code: "no-rows" };
  if (data.length > IMPORT_MAX_ROWS) {
    return { ok: false, code: "too-many-rows", rows: data.length, columns };
  }
  const headers = headerNames(
    Array.from({ length: columns }, (_, i) => lines[headerLine][i] ?? ""),
  );
  return {
    ok: true,
    table: {
      headers,
      columnCount: columns,
      rows: data.map(({ rowNumber, cells }) => ({
        rowNumber,
        cells: Array.from({ length: columns }, (_, i) => cells[i] ?? ""),
      })),
    },
  };
}

/** What the page tells about a file that was read. */
export interface ImportSummary {
  batchId: string;
  fileName: string;
  fileKind: ImportFileKind;
  fileSize: number;
  rowCount: number;
  columnCount: number;
  headers: string[];
  /** The first rows, as text. */
  preview: { rowNumber: number; cells: string[] }[];
  /** "UTF-8, comma separated" for a CSV; null for a workbook. */
  detail: string | null;
  /** An .xlsx: the first sheet's name and the names of the others. */
  sheet: { name: string; others: string[] } | null;
  /** The same file was uploaded before: how many times, and when last (ISO). */
  repeat: { times: number; lastAt: string } | null;
}

export type Sniffed =
  | "zip"
  | "ole"
  | "pdf"
  | "png"
  | "jpg"
  | "gif"
  | "webp"
  | "other";

/** Kind of file by its first bytes, to refuse a renamed one. */
export function sniffKind(head: Uint8Array): Sniffed {
  const starts = (text: string, at = 0) =>
    text.length + at <= head.length &&
    [...text].every((char, i) => head[at + i] === char.charCodeAt(0));
  if (starts("PK\x03\x04")) return "zip";
  if (starts("\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1")) return "ole";
  if (starts("%PDF-")) return "pdf";
  if (starts("\x89PNG\r\n\x1a\n")) return "png";
  if (starts("\xff\xd8\xff")) return "jpg";
  if (starts("GIF87a") || starts("GIF89a")) return "gif";
  if (starts("RIFF") && starts("WEBP", 8)) return "webp";
  return "other";
}

/** What a renamed file really is, in a sentence. */
export const SNIFFED_NAMES: Record<Exclude<Sniffed, "other">, string> = {
  zip: "a ZIP archive",
  ole: "an older Office file (such as .xls)",
  pdf: "a PDF",
  png: "an image",
  jpg: "an image",
  gif: "an image",
  webp: "an image",
};
