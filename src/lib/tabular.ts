// Reading and writing CSV (RFC 4180) as plain text, by hand. Pure: no I/O.
// Reading never evaluates anything; writing makes a cell that a spreadsheet
// would take for a formula safe (E09 S74, and the exports and error report
// after it).

export type Delimiter = "," | ";" | "\t";

/** The text of a file without the byte order mark that Excel writes. */
export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** A CSV the quotes of which are never closed. */
export class CsvFormatError extends Error {
  constructor() {
    super("A quoted CSV field was never closed.");
    this.name = "CsvFormatError";
  }
}

/**
 * The separator of a file: whichever of comma, semicolon and tab is most
 * frequent in its first record outside quotes. Comma if none or a tie.
 */
export function detectDelimiter(text: string): Delimiter {
  const counts: Record<Delimiter, number> = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "\n" || char === "\r")) {
      // The first record that has anything in it.
      if (counts[","] + counts[";"] + counts["\t"] > 0) break;
    } else if (!quoted && char in counts) counts[char as Delimiter] += 1;
  }
  let best: Delimiter = ",";
  for (const candidate of [";", "\t"] as const) {
    if (counts[candidate] > counts[best]) best = candidate;
  }
  return best;
}

/**
 * Records and fields of CSV text. A line break (CRLF, LF or a lone CR) ends a
 * record; a field may be quoted, with "" for a quote and line breaks inside. A
 * quote that is not at the start of a field is an ordinary character. The
 * line break at the very end does not make an empty record.
 */
export function parseCsv(
  text: string,
  delimiter: Delimiter = detectDelimiter(text),
): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  // Whether the current record has begun (so a final line break is not one).
  let started = false;
  const length = text.length;
  for (let i = 0; i < length; i += 1) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else inQuotes = false;
      } else field += char;
      continue;
    }
    if (char === '"' && field === "") {
      inQuotes = true;
      started = true;
    } else if (char === delimiter) {
      row.push(field);
      field = "";
      started = true;
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      started = false;
    } else {
      field += char;
      started = true;
    }
  }
  if (inQuotes) throw new CsvFormatError();
  if (started) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * A text cell that a spreadsheet would run as a formula when opened (it starts
 * with = + - @, a tab or a carriage return) gets a leading apostrophe, so that
 * it is shown as text.
 */
export function neutraliseFormula(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

export type WrittenCell = string | number | null | undefined;

function writeCell(cell: WrittenCell): string {
  // A number is a number, not text: a negative one is not a formula.
  const text =
    typeof cell === "number"
      ? String(cell)
      : neutraliseFormula((cell ?? "").toWellFormed());
  return /[",\r\n]/.test(text) || /^\s|\s$/.test(text)
    ? `"${text.replaceAll('"', '""')}"`
    : text;
}

/**
 * CSV text for rows: UTF-8 with a byte order mark (so that Excel reads it as
 * UTF-8), comma separated, CRLF after every record, quoted where needed.
 */
export function writeCsv(rows: readonly (readonly WrittenCell[])[]): string {
  return `\uFEFF${rows.map((row) => `${row.map(writeCell).join(",")}\r\n`).join("")}`;
}
