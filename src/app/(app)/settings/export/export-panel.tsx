"use client";

// Export all workspace data (E11 S91): ask for the export, watch it be made (the
// page asks how far it has got every few seconds; the job carries on if the page
// is left), and download it. Every state and every number is the server's; this
// page only asks and shows.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { fullDay, moment } from "@/lib/dates";
import {
  EXPORT_POLL_MS,
  FAILURE_TEXT,
  STEP_TEXT,
} from "@/lib/workspace-export";
import type { ExportView } from "@/server/work/workspace-export";
import { readExport, requestExport } from "./actions";

type Problem = null | "failed" | "denied" | "signed-out";

const PATHS = {
  info: "M12 11v5M12 8h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  warn: "M12 3 2 20h20L12 3ZM12 10v4M12 17.5v.5",
  check: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M8 12l3 3 5-6",
  down: "M12 3v12m0 0-4-4m4 4 4-4M4 20h16",
} as const;

function Icon({ path }: { path: string }) {
  return (
    <svg className="xp-ic" viewBox="0 0 24 24" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

function Alert({
  tone,
  icon,
  role,
  children,
}: {
  tone: "danger" | "warning" | "info" | "ok";
  icon: string;
  role: "alert" | "status";
  children: React.ReactNode;
}) {
  return (
    <div className={`alert xp-alert xp-alert-${tone}`} role={role}>
      <Icon path={icon} />
      <div>{children}</div>
    </div>
  );
}

const when = (iso: string | null) => (iso ? moment(new Date(iso)) : "");
const timeOfDay = (iso: string) => moment(new Date(iso)).split(", ")[1];

function Spinner() {
  return <span className="xp-spin" aria-hidden="true" />;
}

export function ExportPanel({
  screen,
  initial,
}: {
  screen: string;
  initial: ExportView;
}) {
  const [view, setView] = useState<ExportView>(initial);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const working = useRef(false);

  async function refresh(): Promise<boolean> {
    const answer = await readExport(screen);
    if (answer.status === "stale-screen") {
      window.location.reload();
      return false;
    }
    if (answer.status === "signed-out") {
      setProblem("signed-out");
      return false;
    }
    if (answer.status === "denied") {
      setProblem("denied");
      return false;
    }
    if (answer.status !== "ok") return false;
    setView(answer.view);
    return true;
  }

  // While it is being made, ask how far it has got.
  useEffect(() => {
    if (view.phase !== "preparing") return;
    const timer = setInterval(async () => {
      if (working.current) return;
      working.current = true;
      try {
        await refresh();
      } catch {
        // The next ask tries again.
      } finally {
        working.current = false;
      }
    }, EXPORT_POLL_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.phase, screen]);

  async function request() {
    if (asking) return;
    setAsking(true);
    setProblem(null);
    try {
      const answer = await requestExport(screen);
      switch (answer.status) {
        case "ok":
        case "busy":
          await refresh();
          return;
        case "denied":
          return setProblem("denied");
        case "signed-out":
          return setProblem("signed-out");
        case "stale-screen":
          return window.location.reload();
        default:
          return setProblem("failed");
      }
    } catch {
      setProblem("failed");
    } finally {
      setAsking(false);
    }
  }

  const { phase } = view;
  const who = view.mine ? `You (${view.requestedBy ?? ""})` : (view.requestedBy ?? "An Admin");
  const others = phase === "preparing" && !view.mine;

  return (
    <div className="xp">
      <p className="xp-crumb">
        <Link href="/settings">&larr; Settings</Link>
      </p>
      <h1>Export workspace data</h1>
      <p className="xp-lead">
        Download a copy of everything in {view.workspaceName}.
        {phase === "idle" &&
          " Your records belong to your business, and you can take them with you at any time."}
      </p>

      {phase === "ready" && !asking && !problem && (
        <Alert tone="ok" icon={PATHS.check} role="status">
          <p>
            <strong>Your export is ready.</strong>
          </p>
          <p>It is available until {when(view.expiresAt)} (about 24 hours).</p>
        </Alert>
      )}
      {phase === "expired" && !asking && !problem && (
        <Alert tone="warning" icon={PATHS.warn} role="status">
          <p>
            <strong>Your last export has expired.</strong>
          </p>
          <p>
            Download links last 24 hours and the file has been deleted. Request
            a new export to get a fresh copy.
          </p>
        </Alert>
      )}
      {phase === "failed" && !asking && !problem && (
        <Alert tone="danger" icon={PATHS.warn} role="alert">
          <p>
            <strong>The export did not finish.</strong>
          </p>
          <p>
            {FAILURE_TEXT[view.failure ?? "other"]} Nothing in your workspace
            was changed. Try again; if it keeps failing, quote reference{" "}
            {view.reference} to whoever looks after your Open Task setup.
          </p>
          <button className="btn btn-primary" type="button" onClick={request}>
            Try again
          </button>
        </Alert>
      )}
      {others && view.startedAt && (
        <Alert tone="info" icon={PATHS.info} role="status">
          <p>
            <strong>An export is already running.</strong>
          </p>
          <p>
            {view.requestedBy} started it at {timeOfDay(view.startedAt)}. Only
            one export can run at a time, so you cannot start another until it
            finishes.
          </p>
        </Alert>
      )}

      {(phase === "idle" || asking || problem) && phase !== "preparing" && (
        <Fresh
          view={view}
          asking={asking}
          problem={problem}
          onRequest={request}
        />
      )}
      {phase === "preparing" && !asking && (
        <section className="xp-card" aria-busy="true" aria-label="Export in progress">
          <div className="xp-head">
            <h2>Export in progress</h2>
            <span className="xp-badge warn">Preparing</span>
          </div>
          <dl className="xp-kv">
            <dt>Requested by</dt>
            <dd>{who}</dd>
            <dt>Started</dt>
            <dd>{when(view.startedAt)}</dd>
          </dl>
          <div
            className="xp-prog"
            role="progressbar"
            aria-label="Export progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={view.progress}
          >
            <span style={{ width: `${view.progress}%` }} />
          </div>
          {others ? (
            <p className="xp-muted xp-small">
              Preparing: {STEP_TEXT[view.step]}. The download will appear here
              for any Admin when it finishes. Phone numbers in this export are
              those of the Admin who requested it.
            </p>
          ) : (
            <>
              <Steps view={view} />
              <p className="xp-muted xp-small">
                This usually takes a few minutes. You can leave this page; the
                download will be here when it is ready.
              </p>
            </>
          )}
          <div className="xp-acts xp-top">
            <button
              className="btn"
              type="button"
              aria-disabled="true"
              aria-describedby="xp-why"
              onClick={(event) => event.preventDefault()}
            >
              Request export
            </button>
            <span id="xp-why" className="xp-muted xp-small">
              {others
                ? `Unavailable while ${view.requestedBy?.split(" ")[0]}'s export is running.`
                : "Unavailable while this export is running."}
            </span>
          </div>
          <p className="xp-status" role="status" aria-live="polite">
            {others
              ? `An export started by ${view.requestedBy} is running.`
              : `Preparing your export: ${STEP_TEXT[view.step]}, ${view.progress} percent.`}
          </p>
        </section>
      )}

      {phase === "ready" && !asking && !problem && (
        <section className="xp-card" aria-label="Latest export">
          <div className="xp-head">
            <h2>Latest export</h2>
            <span className="xp-badge">Ready</span>
          </div>
          <div className="xp-file">
            <Icon path={PATHS.down} />
            <span className="xp-fn">{view.fileName}</span>
            <span className="xp-muted">{view.sizeText}</span>
            <a className="btn btn-primary" href={`/api/export/workspace/${view.id}`}>
              Download
            </a>
          </div>
          <dl className="xp-kv">
            <dt>Requested by</dt>
            <dd>{who}</dd>
            <dt>Finished</dt>
            <dd>{when(view.finishedAt)}</dd>
            <dt>Contains</dt>
            <dd>{view.contains}</dd>
            <dt>Link expires</dt>
            <dd>
              {when(view.expiresAt)} - you must be signed in as an Admin to
              download
            </dd>
          </dl>
          <p className="xp-muted xp-small xp-below">
            Need a fresh copy? A new export replaces this one and its file is
            deleted.
          </p>
          <div className="xp-acts">
            <button className="btn" type="button" onClick={request}>
              Request a new export
            </button>
          </div>
          <p className="xp-status" role="status" aria-live="polite">
            Export ready. {view.sizeText}, expires {when(view.expiresAt)}.
          </p>
        </section>
      )}

      {phase === "expired" && !asking && !problem && (
        <section className="xp-card" aria-label="Latest export">
          <div className="xp-head">
            <h2>Latest export</h2>
            <span className="xp-badge plain">Expired</span>
          </div>
          <div className="xp-file gone">
            <span className="xp-fn">{view.fileName}</span>
            <span className="xp-muted">File deleted</span>
          </div>
          <dl className="xp-kv">
            <dt>Requested by</dt>
            <dd>{who}</dd>
            <dt>Finished</dt>
            <dd>{when(view.finishedAt)}</dd>
            <dt>Expired</dt>
            <dd>{when(view.expiresAt)}</dd>
          </dl>
          <div className="xp-acts">
            <button className="btn btn-primary" type="button" onClick={request}>
              Request export
            </button>
          </div>
          <p className="xp-status" role="status" aria-live="polite">
            Last export expired on {view.expiresAt ? fullDay(new Date(view.expiresAt)) : ""}.
          </p>
        </section>
      )}

      {phase === "failed" && !asking && !problem && (
        <section className="xp-card" aria-label="Latest export">
          <div className="xp-head">
            <h2>Latest export</h2>
            <span className="xp-badge bad">Failed</span>
          </div>
          <dl className="xp-kv xp-flush">
            <dt>Requested by</dt>
            <dd>{who}</dd>
            <dt>Started</dt>
            <dd>{when(view.startedAt)}</dd>
            <dt>Stopped</dt>
            <dd>
              {when(view.finishedAt)} while {view.step === "records"
                ? "writing records"
                : view.step === "files"
                  ? "adding uploaded files"
                  : "packing the zip file"}
            </dd>
          </dl>
          <p className="xp-status" role="status" aria-live="polite">
            Export failed. Try again.
          </p>
        </section>
      )}
    </div>
  );
}

/** The card before any export exists, while asking, and after a request that did not go. */
function Fresh({
  view,
  asking,
  problem,
  onRequest,
}: {
  view: ExportView;
  asking: boolean;
  problem: Problem;
  onRequest: () => void;
}) {
  const plain = asking || problem !== null || view.phase !== "idle";
  const text =
    problem === "denied"
      ? ["You can no longer export workspace data.", "Nothing was requested. Ask another Admin."]
      : problem === "signed-out"
        ? ["You have been signed out.", "Nothing was requested. Sign in again and try again."]
        : ["We could not start the export.", "Nothing was requested. Check your connection and try again."];
  return (
    <section className="xp-card" aria-busy={asking || undefined}>
      {plain ? (
        <>
          <h2>Request an export</h2>
          {!problem && (
            <p className="xp-muted xp-below">
              Everything in the workspace, plus uploaded files. You can leave
              this page once it starts.
            </p>
          )}
        </>
      ) : (
        <>
          <h2>What is in the export</h2>
          <ul className="xp-inc">
            <li>
              Every record, one spreadsheet (CSV) per type: clients, projects,
              tasks, comments, approvals, statuses, custom fields,
              notifications and the activity history.
            </li>
            <li>All uploaded files and deliverables, in their own folder.</li>
            <li>
              A <code>data.json</code> copy of the same records, and a README
              that explains each file.
            </li>
            <li>
              Members&apos; names and emails. Phone numbers are included only
              for you, the Admin requesting the export.
            </li>
            <li>Nothing from any other workspace.</li>
          </ul>
          <Alert tone="info" icon={PATHS.info} role="status">
            <p>
              The file can contain personal data about your clients and team.
              Store it somewhere safe. The download link works for 24 hours and
              only for a signed-in Admin of this workspace.
            </p>
          </Alert>
        </>
      )}
      {problem && (
        <Alert tone="danger" icon={PATHS.warn} role="alert">
          <p>
            <strong>{text[0]}</strong>
          </p>
          <p>{text[1]}</p>
        </Alert>
      )}
      <div className="xp-acts">
        <button
          className={asking ? "btn btn-primary xp-busy" : "btn btn-primary"}
          type="button"
          aria-disabled={asking || undefined}
          onClick={onRequest}
        >
          {asking ? (
            <>
              <Spinner />
              Requesting...
            </>
          ) : problem === "failed" ? (
            "Try again"
          ) : (
            "Request export"
          )}
        </button>
      </div>
      <p className="xp-status" role="status" aria-live="polite">
        {asking
          ? "Sending your request..."
          : problem
            ? "Error: export not requested."
            : "No export has been made yet."}
      </p>
    </section>
  );
}

function Steps({ view }: { view: ExportView }) {
  const order = ["records", "files", "packing"] as const;
  const at = order.indexOf(view.step);
  const label = {
    records: ["Records written to spreadsheets", "Writing records to spreadsheets"],
    files: [
      "Uploaded files added",
      `Adding uploaded files (${view.filesDone} of ${view.filesTotal})`,
    ],
    packing: ["Zip file packed", "Packing the zip file"],
  } as const;
  return (
    <ul className="xp-steps">
      {order.map((step, index) => {
        const state = index < at ? "done" : index === at ? "now" : "todo";
        return (
          <li key={step} className={state}>
            {state === "done" ? (
              <Icon path={PATHS.check} />
            ) : state === "now" ? (
              <Spinner />
            ) : (
              <span className="xp-dot" aria-hidden="true" />
            )}
            {state === "done" ? label[step][0] : label[step][1]}
          </li>
        );
      })}
    </ul>
  );
}
