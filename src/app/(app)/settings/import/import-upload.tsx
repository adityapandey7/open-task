"use client";

// Import, step 1 (E09 S74): choose or drop a spreadsheet, send it, and see its
// headers and first rows. The server decides everything (type by content,
// limits, role); the checks here only save sending a file that cannot work.
import { useEffect, useRef, useState, type DragEvent } from "react";
import {
  IMPORT_MAX_BYTES,
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_ROWS,
  extensionOf,
  fileSize,
  importError,
  type ImportError,
  type ImportSummary,
} from "@/lib/import-file";
import { localFullDay } from "@/lib/dates";
import { writeCsv } from "@/lib/tabular";
import Link from "next/link";
import { Alert, ICON, Icon } from "./import-ui";
import { ImportPreview } from "./import-preview";
import { ImportHeading, ImportSteps } from "./loading-import";

const SAMPLE_CSV = writeCsv([
  ["Task", "Client", "Project", "Assignee", "Status", "Due date", "Priority", "Tags", "Notes"],
  ["Draft the spring newsletter", "Northwind Foods", "Email", "Neha Iyer", "In progress", "2027-01-15", "High", "email, q1", ""],
  ["Refresh the landing page hero", "Bluebird Dental", "Website", "Arjun Rao", "Not started", "2027-01-22", "Medium", "web", "Use the new photos"],
]);

type Known = { name: string; size: number };

type View =
  | { kind: "idle" }
  | { kind: "uploading"; file: File; percent: number }
  | { kind: "done"; summary: ImportSummary }
  /** A file that was refused; `file` is what the browser knows of it. */
  | { kind: "error"; file: Known; error: ImportError }
  /** Nothing came back: the file may be fine, so it can be sent again. */
  | { kind: "failed"; file: File; text: string }
  | { kind: "denied" };

type Answer =
  | { status: "ok"; summary: ImportSummary }
  | { status: "invalid"; error: ImportError }
  | { status: "denied" | "signed-out" | "stale" | "failed" };

function Rules() {
  return (
    <ul className="imp-rules">
      <li>
        <strong>File type</strong>
        <span>.csv or .xlsx only</span>
      </li>
      <li>
        <strong>Size</strong>
        <span>Up to {fileSize(IMPORT_MAX_BYTES)}</span>
      </li>
      <li>
        <strong>Rows and columns</strong>
        <span>
          {IMPORT_MAX_ROWS.toLocaleString("en-US")} rows, {IMPORT_MAX_COLUMNS} columns
        </span>
      </li>
      <li>
        <strong>Excel</strong>
        <span>First sheet only. Formulas are read as text, never run.</span>
      </li>
    </ul>
  );
}

function FileCard({
  file,
  meta,
  children,
}: {
  file: Known;
  meta: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="imp-file">
      <span className="fi" aria-hidden="true">
        {extensionOf(file.name).slice(0, 3).toUpperCase() || "FILE"}
      </span>
      <div className="meta">
        <strong>{file.name}</strong>
        <span>{meta}</span>
      </div>
      {children}
    </div>
  );
}

/** When a file was read: the workspace's day, not the browser's own. */
const readOn = (iso: string) => localFullDay(new Date(iso));

export function ImportUpload({ screen }: { screen: string }) {
  const [view, setView] = useState<View>({ kind: "idle" });
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const request = useRef<XMLHttpRequest | null>(null);

  // A request still going when the page is left is dropped.
  useEffect(() => () => request.current?.abort(), []);

  const choose = () => picker.current?.click();

  function send(file: File) {
    if (file.size > IMPORT_MAX_BYTES) {
      // Not worth sending: the server would refuse it as well.
      return setView({
        kind: "error",
        file: { name: file.name, size: file.size },
        error: importError("too-large", file.name, { size: file.size }),
      });
    }
    const xhr = new XMLHttpRequest();
    request.current = xhr;
    setView({ kind: "uploading", file, percent: 0 });
    const failed = (text: string) => setView({ kind: "failed", file, text });
    xhr.open("POST", "/api/import/upload");
    xhr.setRequestHeader("content-type", "application/octet-stream");
    xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name.toWellFormed()));
    xhr.setRequestHeader("x-screen", screen);
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const percent = Math.round((event.loaded / event.total) * 100);
      setView((now) => (now.kind === "uploading" ? { ...now, percent } : now));
    };
    xhr.onabort = () => setView({ kind: "idle" });
    xhr.onerror = () =>
      failed(`The connection was lost, so ${file.name} was not read. Nothing was saved.`);
    xhr.onload = () => {
      request.current = null;
      let answer: Answer = { status: "failed" };
      try {
        answer = JSON.parse(xhr.responseText) as Answer;
      } catch {
        // Not our answer: treated as a failure.
      }
      if (xhr.status === 404) return setView({ kind: "denied" });
      switch (answer.status) {
        case "ok":
          return setView({ kind: "done", summary: answer.summary });
        case "invalid":
          return setView({
            kind: "error",
            file: { name: file.name, size: file.size },
            error: answer.error,
          });
        case "denied":
          return setView({ kind: "denied" });
        case "stale":
          return window.location.reload();
        case "signed-out":
          return failed(
            `You were signed out, so ${file.name} was not read. Sign in again, then try again. Nothing was saved.`,
          );
        default:
          return failed(
            `Something went wrong on our side, so ${file.name} was not read. Nothing was saved.`,
          );
      }
    };
    xhr.send(file);
  }

  function cancel() {
    request.current?.abort();
    request.current = null;
  }

  function dropped(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    const file = event.dataTransfer.files[0];
    if (file) send(file);
  }

  const dropEvents = {
    onDragEnter: (event: DragEvent) => {
      if (event.dataTransfer.types.includes("Files")) {
        event.preventDefault();
        setOver(true);
      }
    },
    onDragOver: (event: DragEvent) => {
      if (event.dataTransfer.types.includes("Files")) event.preventDefault();
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
        setOver(false);
      }
    },
    onDrop: dropped,
  };

  const dropZone = (tone: "" | "bad" = "", note?: string) => (
    <div className={`imp-drop ${over ? "over" : tone}`} {...dropEvents}>
      <Icon path={ICON.up} className="imp-ico" />
      {over ? (
        <>
          <h2>Drop to upload</h2>
          <p>Release to read this file</p>
        </>
      ) : (
        <>
          <h2>Drop a file here, or choose one</h2>
          <p>
            {note ??
              `CSV or Excel (.xlsx). Up to ${fileSize(IMPORT_MAX_BYTES)}, ${IMPORT_MAX_ROWS.toLocaleString("en-US")} rows and ${IMPORT_MAX_COLUMNS} columns.`}
          </p>
          <button className="btn btn-primary" type="button" onClick={choose}>
            Choose file
          </button>
        </>
      )}
    </div>
  );

  const another = () => (
    <button className="btn btn-secondary btn-small" type="button" onClick={choose}>
      Choose another file
    </button>
  );

  let body: React.ReactNode;
  switch (view.kind) {
    case "idle":
      body = (
        <>
          {dropZone()}
          <p className="imp-hint">
            Your tasks are in a Google Sheet?{" "}
            <Link href="/settings/import/sheets">
              Import from a Google Sheets link
            </Link>
          </p>
          <Rules />
          <p className="imp-hint">
            Only the text of each cell is kept, to build the preview. The
            original file is not stored.{" "}
            <a
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE_CSV)}`}
              download="sample-tasks.csv"
            >
              Download a sample CSV
            </a>
          </p>
        </>
      );
      break;
    case "uploading":
      body = (
        <>
          <FileCard
            file={view.file}
            meta={
              view.percent >= 100
                ? `Uploading ${fileSize(view.file.size)} \u00b7 Reading rows...`
                : `Uploading ${fileSize(view.file.size)}`
            }
          >
            <button className="btn btn-secondary btn-small" type="button" onClick={cancel}>
              Cancel
            </button>
          </FileCard>
          <div
            className="imp-bar"
            role="progressbar"
            aria-label="Upload progress"
            aria-valuenow={view.percent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <i style={{ width: `${view.percent}%` }} />
          </div>
          <p className="imp-hint" role="status" aria-live="polite">
            Reading the file. This usually takes a few seconds.
          </p>
        </>
      );
      break;
    case "denied":
      body = (
        <>
          <Alert tone="danger" icon={ICON.lock}>
            <p>
              <strong>Your role changed, so this file was not uploaded.</strong>
            </p>
            <p>
              Only Admins and Managers can import. Ask an Admin to run the
              import.
            </p>
          </Alert>
          <div className="imp-drop bad">
            <Icon path={ICON.up} className="imp-ico" />
            <h2>Upload not allowed</h2>
            <p>Nothing was saved.</p>
          </div>
        </>
      );
      break;
    case "failed":
      body = (
        <>
          <Alert tone="danger" icon={ICON.warn}>
            <p>
              <strong>The upload did not finish.</strong>
            </p>
            <p>{view.text}</p>
            <div className="imp-acts">
              <button
                className="btn btn-primary btn-small"
                type="button"
                onClick={() => send(view.file)}
              >
                Try again
              </button>
              {another()}
            </div>
          </Alert>
          <FileCard file={view.file} meta={`${fileSize(view.file.size)} \u00b7 not uploaded`} />
        </>
      );
      break;
    case "error": {
      const { error, file } = view;
      const facts = [
        fileSize(file.size),
        error.rows !== undefined ? `${error.rows.toLocaleString("en-US")} rows` : null,
        error.columns !== undefined ? `${error.columns} columns` : null,
        "not uploaded",
      ].filter(Boolean);
      body = (
        <>
          <Alert tone="danger" icon={ICON.warn}>
            <p>
              <strong>{error.title}</strong>
            </p>
            <p>{error.text}</p>
            {another()}
          </Alert>
          {error.code === "wrong-type" &&
            dropZone("bad", "CSV or Excel (.xlsx) only.")}
          {(error.code === "too-large" ||
            error.code === "too-many-rows" ||
            error.code === "too-many-columns") && (
            <FileCard file={file} meta={facts.join(" \u00b7 ")} />
          )}
          {(error.code === "wrong-type" || error.code === "too-large") && <Rules />}
        </>
      );
      break;
    }
    case "done": {
      const { summary } = view;
      const excel = summary.fileKind === "XLSX";
      const named = excel && summary.sheet ? ` on the sheet "${summary.sheet.name}"` : "";
      const meta = [
        fileSize(summary.fileSize),
        `${summary.rowCount.toLocaleString("en-US")} ${summary.rowCount === 1 ? "row" : "rows"}`,
        `${summary.columnCount} ${summary.columnCount === 1 ? "column" : "columns"}`,
        summary.detail ?? (summary.sheet ? `sheet "${summary.sheet.name}"` : null),
      ]
        .filter(Boolean)
        .join(" \u00b7 ");
      body = (
        <>
          <Alert tone="info" icon={ICON.check} role="status">
            <p>
              <strong>File read.</strong>{" "}
              {summary.rowCount.toLocaleString("en-US")} data{" "}
              {summary.rowCount === 1 ? "row" : "rows"} and {summary.columnCount}{" "}
              {summary.columnCount === 1 ? "column" : "columns"} found{named}.
            </p>
          </Alert>
          {excel && summary.sheet && (
            <Alert tone="warning" icon={ICON.info} role="status">
              {summary.sheet.others.length > 0 && (
                <p>
                  This workbook has {summary.sheet.others.length + 1} sheets.
                  Only the first sheet, <strong>{summary.sheet.name}</strong>,
                  is imported. Not imported: {summary.sheet.others.join(", ")}.
                </p>
              )}
              <p>
                Cells that contain formulas are imported as their stored text,
                and the formulas are not run.
              </p>
            </Alert>
          )}
          {summary.repeat && (
            <Alert tone="warning" icon={ICON.info} role="status">
              <p>
                <strong>You uploaded this same file before.</strong>{" "}
                {summary.repeat.times === 1
                  ? `It was read on ${readOn(summary.repeat.lastAt)}.`
                  : `It was read ${summary.repeat.times} times, last on ${readOn(summary.repeat.lastAt)}.`}{" "}
                You can go on, but its tasks may already have been imported.
              </p>
            </Alert>
          )}
          <FileCard file={{ name: summary.fileName, size: summary.fileSize }} meta={meta}>
            {another()}
          </FileCard>
          {!excel && (
            <>
              <h2 className="imp-h">Headers found</h2>
              <p className="imp-hint" style={{ margin: "0 0 12px" }}>
                {summary.headers.join(", ")}
              </p>
            </>
          )}
          <ImportPreview summary={summary} />
          <div className="imp-bottom">
            <p>
              Nothing is created yet. Next you match these columns to task
              fields and check the rows.
            </p>
            <Link
              className="btn btn-primary"
              href={`/settings/import/map?batch=${encodeURIComponent(summary.batchId)}`}
            >
              Continue to mapping <Icon path={ICON.arrow} className="imp-btn-ico" />
            </Link>
          </div>
        </>
      );
      break;
    }
  }

  return (
    <div className="imp">
      <ImportSteps />
      <ImportHeading lead />
      {body}
      <input
        ref={picker}
        type="file"
        hidden
        aria-label="Choose a file to import"
        accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) send(file);
        }}
      />
    </div>
  );
}
