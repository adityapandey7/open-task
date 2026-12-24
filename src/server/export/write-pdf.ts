// The PDF of an export (E09 S79): A4 landscape, a table of the same columns as
// the CSV. Every page repeats the title, the export date and the column
// headings; the footer gives the row range and "Page n of N". Rows are laid
// out whole (a row that does not fit moves to the next page), so none is lost
// or cut. Text is drawn as text: a title starting with "=" is just text here.
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import PDFDocument from "pdfkit";
import {
  EXPORT_COLUMNS,
  exportRecord,
  type ExportSource,
} from "../../lib/export-file";

const FONT = path.join(
  process.cwd(),
  "src",
  "server",
  "export",
  "fonts",
  "Geist-Regular.ttf",
);

const PAGE = { width: 841.89, height: 595.28 } as const;
const MARGIN = 28;
const HEAD_BOTTOM = 78; // where the table starts on every page
const FOOT = 26;
const SIZE = 7.5;
const PAD = 3;
// Relative widths of the columns, in the order of EXPORT_COLUMNS.
const WEIGHTS = [44, 170, 100, 90, 55, 70, 48, 56, 56, 58, 62, 50];

/** Drawing holds up the whole server, so after so many rows others get a turn (S147). */
const ROWS_AT_ONCE = 50;

/** Characters a PDF text run cannot show; lone surrogates are made safe. */
const NOT_TEXT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const clean = (value: string) => value.toWellFormed().replace(NOT_TEXT, "");

export interface PdfOptions {
  /** Shown under the title, e.g. "Exported 18 Dec 2026, 10:42". */
  exportedAt: string;
  /** Tasks the file holds. */
  count: number;
  notice: string | null;
}

export interface PdfResult {
  file: Buffer;
  /** Rows drawn: every task of the export, once. */
  rows: number;
  /** The first and last row number on each page. */
  ranges: { first: number; last: number }[];
}

/** The PDF, built from the pages of the export, and what it holds. */
export async function pdfBuffer(
  pages: AsyncGenerator<ExportSource[]>,
  options: PdfOptions,
): Promise<PdfResult> {
  const doc = new PDFDocument({
    size: [PAGE.width, PAGE.height],
    margin: MARGIN,
    bufferPages: true,
    autoFirstPage: false,
    info: { Title: "Tasks", Creator: "Open Task" },
  });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>((resolve, reject) => {
    doc.on("end", resolve);
    doc.on("error", reject);
  });
  doc.registerFont("body", FONT);

  const inner = PAGE.width - MARGIN * 2;
  const total = WEIGHTS.reduce((a, b) => a + b, 0);
  const widths = WEIGHTS.map((w) => (w / total) * inner);
  const lefts = widths.map((_, i) =>
    widths.slice(0, i).reduce((a, b) => a + b, MARGIN),
  );
  const bottom = PAGE.height - MARGIN - FOOT;
  // The first and last row number of each page, for its footer.
  const ranges: { first: number; last: number }[] = [];
  let pageNo = 0;
  let y = 0;
  let rowNo = 0;

  const startPage = () => {
    doc.addPage();
    pageNo++;
    ranges.push({ first: rowNo + 1, last: rowNo });
    doc.font("body").fontSize(14).fillColor("#1c2826");
    doc.text(pageNo === 1 ? "Tasks" : "Tasks (continued)", MARGIN, MARGIN, {
      lineBreak: false,
    });
    doc.fontSize(8).fillColor("#52605c");
    doc.text(`Exported ${options.exportedAt}`, MARGIN, MARGIN + 22, {
      lineBreak: false,
    });
    doc.text(
      `${options.count.toLocaleString("en-US")} ${options.count === 1 ? "task" : "tasks"}`,
      MARGIN,
      MARGIN + 34,
      { lineBreak: false },
    );
    // Column headings, repeated on every page.
    const headTop = HEAD_BOTTOM - 14;
    doc.rect(MARGIN, headTop, inner, 14).fill("#e8ece9");
    doc.fillColor("#1c2826").fontSize(SIZE);
    EXPORT_COLUMNS.forEach((name, i) => {
      doc.text(name, lefts[i] + PAD, headTop + 4, {
        width: widths[i] - PAD * 2,
        lineBreak: false,
      });
    });
    y = HEAD_BOTTOM;
  };

  const bodyHeight = bottom - HEAD_BOTTOM;
  const rowHeight = (cells: string[]) => {
    doc.font("body").fontSize(SIZE);
    const heights = cells.map((cell, i) =>
      doc.heightOfString(cell, { width: widths[i] - PAD * 2 }),
    );
    return Math.min(Math.max(...heights) + PAD * 2, bodyHeight);
  };

  const drawRow = (cells: string[]) => {
    const height = rowHeight(cells);
    if (pageNo === 0 || y + height > bottom) startPage();
    doc.font("body").fontSize(SIZE).fillColor("#1c2826");
    cells.forEach((cell, i) => {
      doc.text(cell, lefts[i] + PAD, y + PAD, {
        width: widths[i] - PAD * 2,
        height: height - PAD * 2,
        ellipsis: true,
      });
    });
    doc
      .moveTo(MARGIN, y + height)
      .lineTo(MARGIN + inner, y + height)
      .lineWidth(0.4)
      .strokeColor("#dde2de")
      .stroke();
    y += height;
    rowNo++;
    ranges[ranges.length - 1].last = rowNo;
  };

  for await (const page of pages) {
    for (const task of page) {
      drawRow(exportRecord(task).map(clean));
      if (rowNo % ROWS_AT_ONCE === 0) await setImmediate();
    }
  }
  if (pageNo === 0) startPage();
  // The end of the list, and the notice of a capped file, on the last page.
  const closing = [
    `End of list: ${options.count.toLocaleString("en-US")} ${options.count === 1 ? "task" : "tasks"}.`,
    ...(options.notice ? [clean(options.notice)] : []),
  ];
  doc.font("body").fontSize(8);
  const closingHeight = closing.length * 12 + 6;
  if (y + closingHeight > bottom) startPage();
  closing.forEach((line, i) => {
    doc
      .fillColor(i === 0 ? "#52605c" : "#1c2826")
      .text(line, MARGIN, y + 6 + i * 12, { lineBreak: false });
  });

  // Footers, once the number of pages is known.
  const pageTotal = ranges.length;
  for (const [index, range] of ranges.entries()) {
    if (index % ROWS_AT_ONCE === 0) await setImmediate();
    doc.switchToPage(index);
    doc.font("body").fontSize(8).fillColor("#52605c");
    const rows =
      range.last >= range.first
        ? `Rows ${range.first.toLocaleString("en-US")} to ${range.last.toLocaleString("en-US")} of ${options.count.toLocaleString("en-US")}`
        : "No rows";
    const footTop = PAGE.height - MARGIN - 10;
    doc.text(rows, MARGIN, footTop, { lineBreak: false });
    const label = `Page ${index + 1} of ${pageTotal}`;
    doc.text(label, PAGE.width - MARGIN - doc.widthOfString(label), footTop, {
      lineBreak: false,
    });
  }

  await setImmediate();
  doc.end();
  await done;
  return { file: Buffer.concat(chunks), rows: rowNo, ranges };
}
