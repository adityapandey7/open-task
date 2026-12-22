"use client";

// Import, step 1 from a Google Sheets link (E09 S77). The browser checks only
// that the field holds a Google Sheets link (no request is sent otherwise); the
// server checks it again, builds the address it fetches itself, and reads the
// sheet as it would an uploaded CSV. The link is not kept after the read.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { localFullDay } from "@/lib/dates";
import { fileSize, type ImportSummary } from "@/lib/import-file";
import {
  parseSheetLink,
  sheetError,
  type SheetError,
} from "@/lib/google-sheets";
import { Alert, ICON, Icon } from "../import-ui";
import { ImportPreview } from "../import-preview";
import { ImportHeading, ImportSteps } from "../loading-import";

type View =
  | { kind: "idle" }
  | { kind: "reading" }
  | { kind: "done"; summary: ImportSummary; tab: boolean }
  /** The link or the sheet was refused; nothing was stored. */
  | { kind: "error"; error: SheetError }
  /** No answer came: the sheet may be fine, so the link can be sent again. */
  | { kind: "failed"; text: string }
  | { kind: "denied" };

type Answer =
  | { status: "ok"; summary: ImportSummary }
  | { status: "invalid"; error: SheetError }
  | { status: "denied" | "signed-out" | "stale" | "failed" };

/** When a sheet was read: the workspace's day, not the browser's own. */
const readOn = (iso: string) => localFullDay(new Date(iso));

function Help() {
  return (
    <div className="imp-help">
      <h2>How to share the sheet</h2>
      <ol>
        <li>In Google Sheets, choose Share.</li>
        <li>
          Under General access, choose &quot;Anyone with the link&quot; and the
          role Viewer.
        </li>
        <li>Copy the link and paste it here.</li>
      </ol>
      <p>
        We do not ask for your Google account. We read one tab of the sheet
        once, as plain text, and do not keep a connection to it. You can switch
        the sharing off again afterwards.
      </p>
    </div>
  );
}

export function ImportSheets({
  screen,
  admin,
}: {
  screen: string;
  admin: boolean;
}) {
  const [view, setView] = useState<View>({ kind: "idle" });
  const [link, setLink] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);

  // A request still going when the page is left is dropped.
  useEffect(() => () => request.current?.abort(), []);

  const field =
    view.kind === "error" && view.error.field ? view.error : null;
  useEffect(() => {
    if (field) input.current?.focus();
  }, [field]);

  async function read() {
    // Checked here too, so that nothing is sent for a link that cannot work.
    const checked = parseSheetLink(link);
    if (!checked.ok) {
      return setView({ kind: "error", error: sheetError(checked.problem) });
    }
    const controller = new AbortController();
    request.current = controller;
    setView({ kind: "reading" });
    const failed = (text: string) => {
      if (!controller.signal.aborted) setView({ kind: "failed", text });
    };
    try {
      const response = await fetch("/api/import/sheet", {
        method: "POST",
        headers: { "content-type": "application/json", "x-screen": screen },
        body: JSON.stringify({ link }),
        signal: controller.signal,
      });
      let answer: Answer = { status: "failed" };
      try {
        answer = (await response.json()) as Answer;
      } catch {
        // Not our answer: treated as a failure.
      }
      if (controller.signal.aborted) return;
      request.current = null;
      if (response.status === 404) return setView({ kind: "denied" });
      switch (answer.status) {
        case "ok":
          // The link is not kept once the sheet is read.
          setLink("");
          return setView({
            kind: "done",
            summary: answer.summary,
            tab: checked.gid !== null,
          });
        case "invalid":
          return setView({ kind: "error", error: answer.error });
        case "denied":
          return setView({ kind: "denied" });
        case "stale":
          return window.location.reload();
        case "signed-out":
          return failed(
            "You were signed out, so the sheet was not read. Sign in again, then try again. Nothing was saved.",
          );
        default:
          return failed(
            "Something went wrong on our side, so the sheet was not read. Nothing was saved.",
          );
      }
    } catch {
      if (controller.signal.aborted) return;
      failed("The connection was lost, so the sheet was not read. Nothing was saved.");
    }
  }

  function cancel() {
    request.current?.abort();
    request.current = null;
    setView({ kind: "idle" });
  }

  const crumbs = (
    <p className="imp-crumbs">
      {admin && (
        <>
          <Link href="/settings">Settings</Link> /{" "}
        </>
      )}
      <Link href="/settings/import">Import tasks</Link> / Google Sheets
    </p>
  );
  const head = (
    <>
      {crumbs}
      <ImportSteps />
      <ImportHeading
        lead
        title="Import from Google Sheets"
        text={'Paste the link of a Google Sheet that is shared with "Anyone with the link". Step 1 of 3.'}
      />
    </>
  );

  if (view.kind === "denied") {
    return (
      <div className="imp">
        {head}
        <Alert tone="danger" icon={ICON.lock}>
          <p>
            <strong>Your role changed, so the sheet was not read.</strong>
          </p>
          <p>Only Admins and Managers can import. Ask an Admin to import it.</p>
        </Alert>
      </div>
    );
  }

  if (view.kind === "done") {
    const { summary } = view;
    const meta = [
      "Google Sheet",
      view.tab ? "the tab you linked" : "first tab",
      `${summary.rowCount.toLocaleString("en-US")} ${summary.rowCount === 1 ? "row" : "rows"}`,
      `${summary.columnCount} ${summary.columnCount === 1 ? "column" : "columns"}`,
      fileSize(summary.fileSize),
    ].join(" \u00b7 ");
    return (
      <div className="imp">
        {head}
        <Alert tone="info" icon={ICON.check} role="status">
          <p>
            <strong>Sheet read.</strong>{" "}
            {summary.rowCount.toLocaleString("en-US")} data{" "}
            {summary.rowCount === 1 ? "row" : "rows"} and {summary.columnCount}{" "}
            {summary.columnCount === 1 ? "column" : "columns"} found on{" "}
            {view.tab ? "the tab you linked" : "the first tab"}.
          </p>
        </Alert>
        {summary.repeat && (
          <Alert tone="warning" icon={ICON.info} role="status">
            <p>
              <strong>You read this same sheet before.</strong>{" "}
              {summary.repeat.times === 1
                ? `It was read on ${readOn(summary.repeat.lastAt)}.`
                : `It was read ${summary.repeat.times} times, last on ${readOn(summary.repeat.lastAt)}.`}{" "}
              You can go on, but its tasks may already have been imported.
            </p>
          </Alert>
        )}
        <div className="imp-file">
          <span className="fi" aria-hidden="true">
            GS
          </span>
          <div className="meta">
            <strong>{summary.fileName}</strong>
            <span>{meta}</span>
          </div>
          <button
            className="btn btn-secondary btn-small"
            type="button"
            onClick={() => setView({ kind: "idle" })}
          >
            Use a different link
          </button>
        </div>
        <p className="imp-hint" style={{ margin: "0 0 12px" }}>
          Headers: {summary.headers.join(", ")}.
        </p>
        <ImportPreview summary={summary} />
        <div className="imp-bottom">
          <p>
            Nothing is created yet. Only one tab is read. Formulas in the sheet
            are read as text.
          </p>
          <Link
            className="btn btn-primary"
            href={`/settings/import/map?batch=${encodeURIComponent(summary.batchId)}`}
          >
            Continue to mapping <Icon path={ICON.arrow} className="imp-btn-ico" />
          </Link>
        </div>
      </div>
    );
  }

  const reading = view.kind === "reading";
  const alertError = view.kind === "error" && !view.error.field ? view.error : null;
  const retry =
    alertError !== null &&
    (alertError.code === "private" ||
      alertError.code === "timeout" ||
      alertError.code === "unavailable");
  const errorId = "imp-sheet-link-error";
  return (
    <div className="imp">
      {head}
      {alertError && (
        <Alert tone="danger" icon={ICON.warn}>
          <p>
            <strong>{alertError.title}</strong>
          </p>
          <p>{alertError.text}</p>
          {retry && (
            <button
              className="btn btn-primary btn-small"
              type="button"
              onClick={() => void read()}
            >
              Try again
            </button>
          )}
        </Alert>
      )}
      {view.kind === "failed" && (
        <Alert tone="danger" icon={ICON.warn}>
          <p>
            <strong>The sheet was not read.</strong>
          </p>
          <p>{view.text}</p>
          <button
            className="btn btn-primary btn-small"
            type="button"
            onClick={() => void read()}
          >
            Try again
          </button>
        </Alert>
      )}
      <form
        className="imp-sheetform"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!reading) void read();
        }}
      >
        <div className="imp-field">
          <label htmlFor="imp-sheet-link">Google Sheets link</label>
          <input
            ref={input}
            id="imp-sheet-link"
            name="link"
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="https://docs.google.com/spreadsheets/d/..."
            value={link}
            readOnly={reading}
            onChange={(event) => {
              setLink(event.target.value);
              if (view.kind === "error" && view.error.field) {
                setView({ kind: "idle" });
              }
            }}
            aria-invalid={field ? true : undefined}
            aria-describedby={field ? errorId : "imp-sheet-link-hint"}
          />
          {field ? (
            <p className="imp-err imp-sheeterr" id={errorId}>
              <Icon path={ICON.warn} className="imp-err-ico" />
              <span>{field.text}</span>
            </p>
          ) : (
            <p className="imp-hint" id="imp-sheet-link-hint">
              Copy the link from the Share button in Google Sheets.
            </p>
          )}
        </div>
        <div className="imp-acts">
          <button
            className={`btn btn-primary${reading ? " busy" : ""}`}
            type="submit"
            aria-disabled={reading ? true : undefined}
          >
            {reading ? (
              <>
                <span className="imp-spin" aria-hidden="true" /> Reading the sheet...
              </>
            ) : (
              "Read the sheet"
            )}
          </button>
          {reading ? (
            <button className="btn btn-secondary" type="button" onClick={cancel}>
              Cancel
            </button>
          ) : (
            <Link className="btn btn-secondary" href="/settings/import">
              Cancel
            </Link>
          )}
        </div>
      </form>
      {reading && (
        <p className="imp-hint" role="status" aria-live="polite">
          Reading the sheet. This usually takes a few seconds.
        </p>
      )}
      {!reading &&
        view.kind !== "failed" &&
        (alertError === null || alertError.code === "private") && <Help />}
      {!reading && (
        <p className="imp-hint" style={{ marginTop: 16 }}>
          Have a file instead? <Link href="/settings/import">Upload a CSV or Excel file</Link>
        </p>
      )}
    </div>
  );
}
