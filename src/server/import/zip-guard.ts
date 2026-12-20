// Looks into an .xlsx (a ZIP) before it is handed to the reader: how much it
// really unpacks to (the sizes written in a ZIP can lie, so every entry is
// inflated here with a cap), whether it is a workbook at all, and how far out
// its cells reach. Nothing is evaluated. (E09 S74)
import { inflateRawSync } from "node:zlib";

export type ZipFailure = "corrupt" | "expands" | "protected";

export class ZipRefused extends Error {
  constructor(readonly failure: ZipFailure) {
    super(`The ZIP was refused: ${failure}.`);
    this.name = "ZipRefused";
  }
}

export interface WorkbookFacts {
  /** The text of xl/workbook.xml. */
  workbookXml: string;
  /** The highest row and column that a cell with a value reaches, over all sheets. */
  maxRow: number;
  maxColumn: number;
}

const MAX_ENTRIES = 2_000;
const MAX_END_SEARCH = 65_557;
// A cell that holds something (a value, an inline string or a formula).
const VALUED_CELL =
  /<c\b[^>]*?\br="([A-Z]{1,3})(\d{1,8})"[^>]*>\s*<(?:v|is|f)\b/g;

function columnNumber(letters: string): number {
  let n = 0;
  for (const char of letters) n = n * 26 + (char.charCodeAt(0) - 64);
  return n;
}

function endOfDirectory(zip: Buffer): number {
  const lowest = Math.max(0, zip.length - MAX_END_SEARCH);
  for (let at = zip.length - 22; at >= lowest; at -= 1) {
    if (zip.readUInt32LE(at) === 0x06054b50) return at;
  }
  throw new ZipRefused("corrupt");
}

/** Inflates every entry under a total cap; throws ZipRefused. */
export function inspectWorkbook(zip: Buffer, maxUnpacked: number): WorkbookFacts {
  let workbookXml: string | null = null;
  let hasTypes = false;
  let maxRow = 0;
  let maxColumn = 0;
  let left = maxUnpacked;
  try {
    const end = endOfDirectory(zip);
    const entries = zip.readUInt16LE(end + 10);
    let at = zip.readUInt32LE(end + 16);
    if (entries === 0xffff || at === 0xffffffff || entries > MAX_ENTRIES) {
      throw new ZipRefused("corrupt");
    }
    for (let i = 0; i < entries; i += 1) {
      if (zip.readUInt32LE(at) !== 0x02014b50) throw new ZipRefused("corrupt");
      const flags = zip.readUInt16LE(at + 8);
      const method = zip.readUInt16LE(at + 10);
      const packed = zip.readUInt32LE(at + 20);
      const nameLength = zip.readUInt16LE(at + 28);
      const extraLength = zip.readUInt16LE(at + 30);
      const commentLength = zip.readUInt16LE(at + 32);
      const local = zip.readUInt32LE(at + 42);
      const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
      at += 46 + nameLength + extraLength + commentLength;
      if (flags & 1) throw new ZipRefused("protected");
      if (name.endsWith("/")) continue;

      if (zip.readUInt32LE(local) !== 0x04034b50) throw new ZipRefused("corrupt");
      const start =
        local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      if (start + packed > zip.length) throw new ZipRefused("corrupt");
      const packedData = zip.subarray(start, start + packed);
      let data: Buffer;
      if (method === 0) data = packedData;
      else if (method === 8) {
        try {
          // Never more than what is left of the total.
          data = inflateRawSync(packedData, { maxOutputLength: Math.max(left, 1) });
        } catch (error) {
          if ((error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") {
            throw new ZipRefused("expands");
          }
          throw new ZipRefused("corrupt");
        }
      } else throw new ZipRefused("corrupt");
      left -= data.length;
      if (left < 0) throw new ZipRefused("expands");

      if (name === "[Content_Types].xml") hasTypes = true;
      else if (name === "xl/workbook.xml") workbookXml = data.toString("utf8");
      else if (/^xl\/worksheets\/[^/]+\.xml$/.test(name)) {
        for (const [, letters, row] of data.toString("utf8").matchAll(VALUED_CELL)) {
          maxRow = Math.max(maxRow, Number(row));
          maxColumn = Math.max(maxColumn, columnNumber(letters));
        }
      }
    }
  } catch (error) {
    if (error instanceof ZipRefused) throw error;
    // A read past the end of the buffer, and so on.
    throw new ZipRefused("corrupt");
  }
  if (!hasTypes || workbookXml === null) throw new ZipRefused("corrupt");
  return { workbookXml, maxRow, maxColumn };
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function unescapeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === "#") {
      const code =
        body[1] === "x" || body[1] === "X"
          ? Number.parseInt(body.slice(2), 16)
          : Number(body.slice(1));
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    }
    return ENTITIES[body] ?? whole;
  });
}

/** The sheet names in workbook order. */
export function sheetNames(workbookXml: string): string[] {
  return [...workbookXml.matchAll(/<sheet\b[^>]*?\bname="([^"]*)"/g)].map(
    ([, name]) => unescapeXml(name),
  );
}
