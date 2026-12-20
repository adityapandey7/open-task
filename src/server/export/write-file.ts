// The bytes of an export (E09 S78): CSV streamed a page at a time, and an Excel
// workbook of one sheet. Every cell is text. CSV goes through `writeCsv`, which
// puts an apostrophe before text a spreadsheet would run as a formula; the
// workbook writes every cell as a string cell (`type: String`, never 'Formula'),
// with the same apostrophe, so that nothing in it is, or can become, a formula.
import writeExcelFile, { type Row } from "write-excel-file/node";
import {
  EXPORT_COLUMNS,
  exportRecord,
  type ExportSource,
} from "../../lib/export-file";
import { neutraliseFormula, writeCsv } from "../../lib/tabular";

const BOM = "\uFEFF";
// Characters XML 1.0 cannot hold (they would make the workbook unreadable).
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/**
 * The CSV as a stream: the header, then each page as it is read, then the notice
 * of a capped file. The first page is read before this returns, so a failure
 * of the database is an error of the request, not of a half-sent file.
 */
export async function csvStream(
  pages: AsyncGenerator<ExportSource[]>,
  notice: string | null,
): Promise<ReadableStream<Uint8Array>> {
  const encoder = new TextEncoder();
  let ahead: IteratorResult<ExportSource[]> | null = await pages.next();
  let header = true;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      let text = "";
      if (header) {
        header = false;
        text = writeCsv([[...EXPORT_COLUMNS]]);
      }
      const page = ahead ?? (await pages.next());
      ahead = null;
      if (page.done) {
        // Only the BOM of the very first write is kept.
        if (notice) text += writeCsv([[notice]]).slice(BOM.length);
        if (text) controller.enqueue(encoder.encode(text));
        controller.close();
        return;
      }
      text += writeCsv(page.value.map(exportRecord)).slice(BOM.length);
      controller.enqueue(encoder.encode(text));
    },
    async cancel() {
      await pages.return(undefined);
    },
  });
}

/** The workbook: one sheet "Tasks", a bold frozen header row, every cell text. */
export async function xlsxBuffer(
  pages: AsyncGenerator<ExportSource[]>,
  notice: string | null,
): Promise<Buffer> {
  const text = (value: string) => ({
    type: String,
    value: neutraliseFormula(value.toWellFormed().replace(NOT_XML, "")),
  });
  const rows: Row[] = [
    EXPORT_COLUMNS.map((name) => ({
      type: String,
      value: name,
      fontWeight: "bold",
    })),
  ];
  for await (const page of pages) {
    for (const task of page) rows.push(exportRecord(task).map(text));
  }
  if (notice) rows.push([text(notice)]);
  return writeExcelFile(rows, {
    sheet: "Tasks",
    stickyRowsCount: 1,
    columns: [
      { width: 9 },
      { width: 44 },
      { width: 24 },
      { width: 24 },
      { width: 16 },
      { width: 20 },
      { width: 10 },
      { width: 12 },
      { width: 12 },
      { width: 18 },
      { width: 24 },
      { width: 11 },
    ],
  }).toBuffer();
}
