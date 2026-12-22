"use client";

// Import, step 3 (E09 S76): confirm what will happen, start the run, watch it
// (the page asks how far it has got every moment; the run itself carries on if
// the page is left), and read the result with the error report. Every count and
// every check is the server's; this page only asks and shows.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { extensionOf } from "@/lib/import-file";
import {
  IMPORT_LISTED_ROWS,
  IMPORT_POLL_MS,
  percentOf,
  plural,
  processedOf,
  reportedOf,
} from "@/lib/import-run";
import { localFullDay, moment } from "@/lib/dates";
import type { RunPhase, RunView } from "@/server/work/import-run";
import { Modal } from "../../../people/modal";
import { Alert, ICON, Icon } from "../import-ui";
import { ImportHeading, ImportSteps } from "../loading-import";
import { pollRun, readRun, resumeRun, startRun } from "./actions";

type Problem =
  | null
  | "failed"
  | "busy"
  | "rights"
  | "signed-out"
  | "stale";

const WORKING: RunPhase[] = ["running"];

export function ImportRun({
  screen,
  admin,
  workspace,
  initial,
}: {
  screen: string;
  admin: boolean;
  workspace: string;
  initial: RunView;
}) {
  const [run, setRun] = useState<RunView>(initial);
  const [asking, setAsking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const [lost, setLost] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const working = useRef(false);

  const { phase: now } = run;

  // While it runs, ask how far it has got; when it stops, read the whole result.
  useEffect(() => {
    if (!WORKING.includes(now)) return;
    const timer = setInterval(async () => {
      if (working.current) return;
      working.current = true;
      try {
        const answer = await pollRun(screen, run.id);
        if (answer.status === "stale-screen") return window.location.reload();
        if (answer.status !== "ok") {
          setLost((n) => n + 1);
          return;
        }
        setLost(0);
        if (answer.phase === "running") {
          setRun((was) => ({ ...was, counts: answer.counts }));
          return;
        }
        const whole = await readRun(screen, run.id);
        if (whole.status === "ok") {
          setRun(whole.run);
          if (whole.run.phase === "done") {
            setToast(`Import finished. ${plural(whole.run.counts.created, "task")} created.`);
          }
        } else {
          setLost((n) => n + 1);
        }
      } catch {
        setLost((n) => n + 1);
      } finally {
        working.current = false;
      }
    }, IMPORT_POLL_MS);
    return () => clearInterval(timer);
  }, [now, run.id, screen]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 10_000);
    return () => clearTimeout(timer);
  }, [toast]);

  async function reload() {
    const whole = await readRun(screen, run.id);
    if (whole.status === "ok") setRun(whole.run);
    else if (whole.status === "stale-screen") window.location.reload();
    else if (whole.status === "signed-out") setProblem("signed-out");
    else setProblem("stale");
  }

  async function start() {
    setAsking(false);
    setStarting(true);
    setProblem(null);
    try {
      const answer = await startRun(screen, run.id);
      switch (answer.status) {
        case "ok":
          await reload();
          return;
        case "denied":
          return setProblem("rights");
        case "busy":
          return setProblem("busy");
        case "signed-out":
          return setProblem("signed-out");
        case "stale-screen":
          return window.location.reload();
        case "not-found":
        case "not-mapped":
          return setProblem("stale");
        default:
          return setProblem("failed");
      }
    } catch {
      setProblem("failed");
    } finally {
      setStarting(false);
    }
  }

  async function resume() {
    setResuming(true);
    setProblem(null);
    try {
      const answer = await resumeRun(screen, run.id);
      switch (answer.status) {
        case "ok":
        case "not-stopped":
          await reload();
          return;
        case "denied":
          return setProblem("rights");
        case "busy":
          return setProblem("busy");
        case "signed-out":
          return setProblem("signed-out");
        case "stale-screen":
          return window.location.reload();
        case "not-found":
          return setProblem("stale");
        default:
          return setProblem("failed");
      }
    } catch {
      setProblem("failed");
    } finally {
      setResuming(false);
    }
  }

  const { counts } = run;
  const finished = run.phase === "done";
  const head = (
    <>
      <p className="imp-crumbs">
        {admin && (
          <>
            <Link href="/settings">Settings</Link> /{" "}
          </>
        )}
        <Link href="/settings/import">Import tasks</Link> / {finished ? "Result" : "Run import"}
      </p>
      <ImportSteps current={3} />
      <ImportHeading
        lead
        title="Run import"
        text={
          finished && run.finishedAt
            ? `Finished ${moment(new Date(run.finishedAt))}.`
            : "Step 3 of 3."
        }
      />
    </>
  );

  const confirm = run.phase === "confirm";
  const file = (
    <div className="imp-file">
      <span className="fi" aria-hidden="true">
        {extensionOf(run.fileName).slice(0, 3).toUpperCase() || "FILE"}
      </span>
      <div className="meta">
        <strong>{run.fileName}</strong>
        <span>
          {plural(run.rowCount, "row")}
          {confirm
            ? ` \u00b7 ${counts.pending.toLocaleString("en-US")} ready \u00b7 ${counts.skipped.toLocaleString("en-US")} flagged`
            : ""}
          {run.mappedBy ? ` \u00b7 mapped by ${run.mappedBy}` : ""}
        </span>
      </div>
    </div>
  );

  const problems = <Problems problem={problem} onRetry={run.phase === "confirm" ? start : resume} />;

  // ---- Starting (mockup 7) ----
  if (starting) {
    return (
      <div className="imp">
        {head}
        {file}
        <div className="imp-bottom">
          <p role="status">Starting the import...</p>
          <button className="btn btn-primary busy" type="button" aria-disabled="true">
            <span className="imp-spin" aria-hidden="true" /> Starting...
          </button>
        </div>
      </div>
    );
  }

  // ---- Running (mockup 8) ----
  if (run.phase === "running") {
    const percent = percentOf(counts);
    return (
      <div className="imp">
        {head}
        {file}
        <section className="imp-run" aria-labelledby="imp-run-h">
          <h2 id="imp-run-h" className="imp-h">
            Importing...
          </h2>
          <div
            className="imp-bar"
            role="progressbar"
            aria-label="Import progress"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <i style={{ width: `${percent}%` }} />
          </div>
          <p className="imp-progress" role="status">
            <span className="imp-spin" aria-hidden="true" />{" "}
            {`${processedOf(counts).toLocaleString("en-US")} of ${plural(counts.rows, "row")} processed. ${plural(counts.created, "task")} created, ${counts.skipped + counts.failed} skipped.`}
          </p>
          <p className="imp-hint">
            You can leave this page. The import keeps running and the result will be here when you
            come back.
          </p>
          {lost >= 2 && (
            <p className="imp-hint" role="status">
              We could not reach the server just now. The import is not affected; this page keeps
              trying.
            </p>
          )}
        </section>
      </div>
    );
  }

  // ---- Stopped: interrupted, or the person's rights changed (mockup 9) ----
  if (
    run.phase === "interrupted" ||
    run.phase === "stopped-role" ||
    run.phase === "stopped-deactivated"
  ) {
    const left = counts.pending;
    return (
      <div className="imp">
        {head}
        {file}
        {problems}
        <Alert tone="danger" icon={run.phase === "interrupted" ? ICON.warn : ICON.lock}>
          <p>
            <strong>
              {run.phase === "interrupted"
                ? "The import stopped before it finished."
                : run.phase === "stopped-role"
                  ? "The import stopped because the role of the person who started it changed."
                  : "The import stopped because the person who started it was deactivated."}
            </strong>
          </p>
          {run.phase !== "interrupted" && (
            <p>
              {run.stoppedFor ?? "The person who started it"}{" "}
              {run.phase === "stopped-role"
                ? "can no longer import tasks, so the run stopped safely."
                : "can no longer sign in, so the run stopped safely."}{" "}
              Resuming makes you the person it runs for.
            </p>
          )}
          <p>
            {plural(counts.created, "task")} {counts.created === 1 ? "was" : "were"} created and{" "}
            {plural(reportedOf(counts), "row")} {reportedOf(counts) === 1 ? "was" : "were"} skipped
            before it stopped. The remaining {plural(left, "row")}{" "}
            {left === 1 ? "was" : "were"} not processed. Resuming continues where it stopped and
            does not create anything twice.
          </p>
          <div className="imp-acts">
            <button
              className={`btn btn-small btn-primary${resuming ? " busy" : ""}`}
              type="button"
              aria-disabled={resuming || undefined}
              onClick={() => !resuming && resume()}
            >
              {resuming ? (
                <>
                  <span className="imp-spin" aria-hidden="true" /> Resuming...
                </>
              ) : (
                "Resume import"
              )}
            </button>
            <a className="btn btn-small btn-secondary" href={`/api/import/report?batch=${run.id}`}>
              Download report so far
            </a>
          </div>
        </Alert>
      </div>
    );
  }

  // ---- Confirm (mockups 4, 5, 6, 16) ----
  if (confirm) {
    const nothing = run.willCreate === 0;
    const tiles = (
      <div className="imp-sumgrid" role="group" aria-label="Result">
        <Tile n={counts.rows} label="rows in the file" />
        <Tile n={run.willCreate} label="will be created" tone="g" />
        <Tile n={counts.skipped} label="will be skipped" tone="r" />
        <Tile n={counts.already} label="already imported" tone={counts.already > 0 ? "y" : undefined} />
      </div>
    );
    return (
      <div className="imp">
        {head}
        {run.repeat && (
          <Alert tone="warning" icon={ICON.warn} role="status">
            <p>
              <strong>You imported this file before.</strong>
            </p>
            <p>
              The same file was imported on {localFullDay(new Date(run.repeat.at))}
              {run.repeat.by ? ` by ${run.repeat.by}` : ""} and created{" "}
              {plural(run.repeat.created, "task")}. Running it again creates only rows that were not
              created before
              {counts.already > 0 ? `, and skips the ${counts.already.toLocaleString("en-US")} that already exist` : ""}.
            </p>
          </Alert>
        )}
        {file}
        {problem ? (
          problems
        ) : (
          <>
            {tiles}
            {!run.repeat || !nothing ? (
              <section className="imp-run" aria-labelledby="imp-what-h">
                <h2 id="imp-what-h" className="imp-h">
                  What will happen
                </h2>
                <ul className="imp-list">
                  <li>
                    {plural(run.willCreate, "task")} {run.willCreate === 1 ? "is" : "are"} created,
                    marked with the source &quot;import&quot;.
                  </li>
                  {counts.skipped > 0 && (
                    <li>
                      {plural(counts.skipped, "row")} {counts.skipped === 1 ? "is" : "are"} skipped
                      and listed in a downloadable error report.
                    </li>
                  )}
                  {run.limitedTo && (
                    <li>
                      You are a Manager: rows for clients that are not assigned to you are skipped
                      when the import runs.
                    </li>
                  )}
                  <li>No notification is sent for imported tasks.</li>
                  <li>
                    You can run the import once. Running it again skips rows that were already
                    created.
                  </li>
                </ul>
              </section>
            ) : null}
            <div className="imp-bottom">
              <p>
                {nothing && run.repeat
                  ? `Nothing new to create.${counts.skipped > 0 ? ` ${plural(counts.skipped, "row")} ${counts.skipped === 1 ? "is" : "are"} flagged.` : ""}`
                  : "Imported tasks can be changed or deleted like any other task. There is no one-click undo."}
              </p>
              <Link
                className="btn btn-secondary"
                href={`/settings/import/map?batch=${encodeURIComponent(run.id)}`}
              >
                Back to mapping
              </Link>
              <button
                className="btn btn-primary"
                type="button"
                aria-disabled={nothing || undefined}
                onClick={() => !nothing && setAsking(true)}
              >
                {nothing ? "Nothing to import" : `Import ${plural(run.willCreate, "task")}`}
              </button>
            </div>
          </>
        )}
        {asking && (
          <Modal title={`Create ${plural(run.willCreate, "task")}?`} busy={false} onClose={() => setAsking(false)}>
            {(close) => (
              <>
                <p>
                  This creates <strong>{plural(run.willCreate, "task")}</strong> in {workspace} from{" "}
                  {run.fileName}.
                  {counts.skipped > 0
                    ? ` ${plural(counts.skipped, "row")} will be skipped.`
                    : ""}
                </p>
                <div className="dfoot">
                  <button className="btn btn-secondary" type="button" data-autofocus onClick={close}>
                    Cancel
                  </button>
                  <button className="btn btn-primary" type="button" onClick={start}>
                    Create {plural(run.willCreate, "task")}
                  </button>
                </div>
              </>
            )}
          </Modal>
        )}
      </div>
    );
  }

  // ---- The result (mockups 10, 11, 12, 13, 15) ----
  const skipped = reportedOf(counts);
  const allSkipped = counts.created === 0 && counts.already === 0;
  const manager = run.limitedTo !== null;
  return (
    <div className="imp">
      {head}
      {problems}
      {allSkipped ? (
        <Alert tone="danger" icon={ICON.warn}>
          <p>
            <strong>No tasks were created.</strong>
          </p>
          <p>
            {skipped === counts.rows
              ? `All ${plural(counts.rows, "row")} were skipped.`
              : `${plural(skipped, "row")} ${skipped === 1 ? "was" : "were"} skipped.`}{" "}
            {commonReason(run.skipped, skipped)}
          </p>
        </Alert>
      ) : skipped > 0 ? (
        <Alert tone="warning" icon={ICON.warn} role="status">
          <p>
            <strong>
              Import finished with {plural(skipped, "row")} skipped.
            </strong>{" "}
            {plural(counts.created, "task")} {counts.created === 1 ? "was" : "were"} created
            {manager ? " for your clients" : ""}.
            {counts.already > 0
              ? ` ${plural(counts.already, "row")} ${counts.already === 1 ? "was" : "were"} skipped because ${counts.already === 1 ? "it was" : "they were"} already imported.`
              : ""}
          </p>
        </Alert>
      ) : (
        <Alert tone="info" icon={ICON.check} role="status">
          <p>
            <strong>Import finished.</strong>{" "}
            {counts.already > 0
              ? `${plural(counts.created, "new task")} ${counts.created === 1 ? "was" : "were"} created and ${plural(counts.already, "row")} ${counts.already === 1 ? "was" : "were"} skipped because ${counts.already === 1 ? "it was" : "they were"} already imported.`
              : counts.created === counts.rows
                ? `All ${plural(counts.rows, "row")} ${counts.rows === 1 ? "was" : "were"} created as ${counts.rows === 1 ? "a task" : "tasks"}.`
                : `${plural(counts.created, "task")} created.`}
          </p>
        </Alert>
      )}
      <div className="imp-sumgrid" role="group" aria-label="Result">
        <Tile n={counts.rows} label="rows in the file" />
        <Tile n={counts.created} label="created" tone="g" />
        <Tile n={skipped} label="skipped, see report" tone={skipped > 0 ? "r" : undefined} />
        <Tile n={counts.already} label="already imported" tone={counts.already > 0 ? "y" : undefined} />
      </div>
      {skipped > 0 && <Skipped run={run} skipped={skipped} />}
      <div className="imp-bottom">
        <p>
          {skipped === 0
            ? 'These tasks have the source "import" in their history.'
            : manager
              ? "Ask an Admin to import the rows for the other clients."
              : ""}
        </p>
        <Link className="btn btn-secondary" href="/settings/import">
          Import another file
        </Link>
        {counts.created > 0 || counts.already > 0 ? (
          <Link className="btn btn-primary" href="/dashboard">
            View imported tasks
          </Link>
        ) : null}
      </div>
      {toast && (
        <div className="imp-toast" role="status">
          <Icon path={ICON.check} />
          {toast}
        </div>
      )}
    </div>
  );
}

function Tile({ n, label, tone }: { n: number; label: string; tone?: "g" | "r" | "y" }) {
  return (
    <div className={`imp-sum${tone ? ` ${tone}` : ""}`}>
      <strong>{n.toLocaleString("en-US")}</strong>
      <span>{label}</span>
    </div>
  );
}

/** The reason the skipped rows share, in words (mockup 13). */
function commonReason(rows: RunView["skipped"], total: number): string {
  if (rows.length === 0) return "";
  const tally = new Map<string, number>();
  for (const row of rows) tally.set(row.reason, (tally.get(row.reason) ?? 0) + 1);
  const [reason, times] = [...tally].sort((a, b) => b[1] - a[1])[0];
  if (times === total) return reason;
  return times > 1 ? `Most often: ${reason}` : `For example: ${reason}`;
}

function Skipped({ run, skipped }: { run: RunView; skipped: number }) {
  const rows = run.skipped;
  return (
    <section aria-labelledby="imp-skipped-h">
      <div className="imp-sechead">
        <h2 id="imp-skipped-h" className="imp-h">
          Skipped rows
        </h2>
        <a className="btn btn-secondary" href={`/api/import/report?batch=${run.id}`}>
          <Icon path={ICON.down} className="imp-btn-ico" /> Download error report (CSV)
        </a>
      </div>
      <div className="imp-scroll imp-wide" role="region" aria-label="Skipped rows" tabIndex={0}>
        <table className="imp-table">
          <thead>
            <tr>
              <th className="rn">Row</th>
              <th>Title</th>
              <th>Client</th>
              <th className="wrap">Reason</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.rowNumber} className="imp-flag">
                <td className="rn">{row.rowNumber}</td>
                <td>{row.title}</td>
                <td>{row.client}</td>
                <td className="wrap">
                  <span className="imp-why">{row.reason}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="imp-rcards">
        {rows.map((row) => (
          <div key={row.rowNumber} className="imp-rcard imp-flag">
            <strong>
              Row {row.rowNumber}: {row.title || "(no title)"}
            </strong>
            {row.client}
            <span className="imp-why">{row.reason}</span>
          </div>
        ))}
      </div>
      <p className="imp-hint">
        {skipped > Math.min(rows.length, IMPORT_LISTED_ROWS)
          ? `Showing ${rows.length} of ${skipped.toLocaleString("en-US")}. The full list is in the CSV. `
          : ""}
        Fix those rows in your file and import it again: rows that were already created are skipped.
      </p>
    </section>
  );
}

function Problems({ problem, onRetry }: { problem: Problem; onRetry: () => void }) {
  if (!problem) return null;
  if (problem === "rights") {
    return (
      <Alert tone="danger" icon={ICON.lock}>
        <p>
          <strong>Your role changed, so the import was not started.</strong>
        </p>
        <p>Only Admins and Managers can import. Nothing was created.</p>
      </Alert>
    );
  }
  if (problem === "signed-out") {
    return (
      <Alert tone="danger" icon={ICON.lock}>
        <p>
          <strong>Your sign-in expired.</strong>
        </p>
        <p>Sign in again to continue. Your file and mapping are kept, so you can pick up here.</p>
        <Link className="btn btn-primary btn-small" href="/sign-in">
          Sign in
        </Link>
      </Alert>
    );
  }
  if (problem === "stale") {
    return (
      <Alert tone="danger" icon={ICON.warn}>
        <p>
          <strong>This import is no longer here.</strong>
        </p>
        <p>It was removed or has not been mapped. Upload the file again to start a new import.</p>
        <Link className="btn btn-primary btn-small" href="/settings/import">
          Upload a file
        </Link>
      </Alert>
    );
  }
  return (
    <Alert tone="danger" icon={ICON.warn}>
      <p>
        <strong>We could not start the import.</strong>
      </p>
      <p>
        {problem === "busy"
          ? "Another import for this workspace is still running. Wait for it to finish, then try again."
          : "Check your connection and try again. Nothing was created."}
      </p>
      <button className="btn btn-small btn-primary" type="button" onClick={onRetry}>
        Try again
      </button>
    </Alert>
  );
}
