import { IMPORT_PREVIEW_ROWS, type ImportSummary } from "@/lib/import-file";

/**
 * The first rows of what was read, as a table (wide screens) and as cards
 * (phones). Step 1 shows this after a file (S74) and after a Google Sheet (S77).
 */
export function ImportPreview({ summary }: { summary: ImportSummary }) {
  const shown = summary.preview;
  return (
    <>
      <div
        className="imp-scroll"
        role="region"
        aria-label="First rows of the file"
        tabIndex={0}
      >
        <table className="imp-table">
          <caption>
            {summary.rowCount <= IMPORT_PREVIEW_ROWS
              ? `All ${summary.rowCount} ${summary.rowCount === 1 ? "row" : "rows"}`
              : `First ${shown.length} of ${summary.rowCount.toLocaleString("en-US")} rows`}
          </caption>
          <thead>
            <tr>
              <th className="rn">#</th>
              {summary.headers.map((header, i) => (
                <th key={i}>{header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.rowNumber}>
                <td className="rn">{row.rowNumber}</td>
                {row.cells.map((cell, i) => (
                  <td key={i}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="imp-cards">
        <p className="cap">
          {summary.rowCount <= 3
            ? `All ${summary.rowCount} ${summary.rowCount === 1 ? "row" : "rows"}`
            : `First 3 of ${summary.rowCount.toLocaleString("en-US")} rows`}
        </p>
        {shown.slice(0, 3).map((row) => {
          const filled = row.cells
            .map((cell, i) => ({ cell, header: summary.headers[i] }))
            .filter(({ cell }) => cell !== "");
          const [first, ...rest] = filled;
          return (
            <div className="imp-card" key={row.rowNumber}>
              <strong>
                {row.rowNumber}. {first?.cell ?? "(empty row)"}
              </strong>
              {rest
                .slice(0, 6)
                .map(({ cell, header }) => `${header}: ${cell}`)
                .join(" \u00b7 ")}
            </div>
          );
        })}
      </div>
    </>
  );
}
