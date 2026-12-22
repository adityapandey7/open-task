"use client";

// One personal data request (E11 S93 mockup states 7 to 10): an erasure that is
// running, an access copy being made, the finished access copy with its
// download, the summary of a done erasure, and a request that stopped, with Try
// again. Every state and every number is the server's; while a request is being
// made the page asks how far it has got every few seconds.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { fullDay, moment } from "@/lib/dates";
import {
  ACCESS_FAILURE_TEXT,
  DATA_POLL_MS,
  FAILED_AT_TEXT,
  STEP_TEXT,
  keptLines,
  removedLines,
} from "@/lib/data-requests";
import type { DetailView } from "@/server/work/data-requests";
import { readRequestAction, retryAccessAction, retryErasureAction } from "../actions";
import { ErasureDialog } from "../erasure-dialog";
import { Alert, Icon, PATHS, Spinner } from "../parts";

type Problem = null | "failed" | "denied" | "signed-out";

const when = (iso: string | null) => (iso ? moment(new Date(iso)) : "");

export function RequestPanel({
  screen,
  initial,
}: {
  screen: string;
  initial: DetailView;
}) {
  const [view, setView] = useState<DetailView>(initial);
  const [problem, setProblem] = useState<Problem>(null);
  const [retrying, setRetrying] = useState(false);
  const [asking, setAsking] = useState(false);
  const [dialogProblem, setDialogProblem] = useState<string | null>(null);
  const working = useRef(false);
  const opener = useRef<HTMLButtonElement>(null);

  async function refresh(): Promise<boolean> {
    const answer = await readRequestAction(screen, view.id);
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
    }, DATA_POLL_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.phase, view.id, screen]);

  const { phase, kind } = view;
  const person = view.person;

  async function retryAccess() {
    if (retrying) return;
    setRetrying(true);
    setProblem(null);
    try {
      const answer = await retryAccessAction(screen, view.id);
      if (answer.status === "stale-screen") return window.location.reload();
      if (answer.status === "signed-out") return setProblem("signed-out");
      if (answer.status === "denied") return setProblem("denied");
      if (answer.status === "failed") return setProblem("failed");
      await refresh();
    } catch {
      setProblem("failed");
    } finally {
      setRetrying(false);
    }
  }

  async function retryErase(typed: string) {
    if (retrying) return;
    setRetrying(true);
    setDialogProblem(null);
    try {
      const answer = await retryErasureAction(screen, view.id, typed);
      switch (answer.status) {
        case "stale-screen":
          return window.location.reload();
        case "email-mismatch":
          return setDialogProblem("That is not their email. Nothing was changed.");
        case "ok":
        case "already":
        case "failed":
          setAsking(false);
          await refresh();
          return;
        default:
          setAsking(false);
          await refresh();
          setProblem(answer.status === "signed-out" ? "signed-out" : "failed");
      }
    } catch {
      setDialogProblem("We could not erase this person. Nothing was changed. Try again.");
    } finally {
      setRetrying(false);
    }
  }

  const title = kind === "ACCESS" ? `Access copy for ${person}` : `Erasure of ${person}`;
  const kindText = kind === "ACCESS" ? "access copy" : "erasure";
  const tryAgain = () => {
    if (kind === "ACCESS") void retryAccess();
    else {
      setDialogProblem(null);
      setAsking(true);
    }
  };

  return (
    <div className="xp dr">
      <p className="xp-crumb">
        <Link href="/settings/data-requests">&larr; Personal data requests</Link>
      </p>
      <h1>{title}</h1>

      {problem && (
        <Alert tone="danger" icon={PATHS.warn} role="alert">
          <p>
            <strong>
              {problem === "denied"
                ? "You can no longer handle personal data requests."
                : problem === "signed-out"
                  ? "You have been signed out."
                  : "We could not do that."}
            </strong>
          </p>
          <p>
            {problem === "signed-out"
              ? "Nothing was changed. Sign in again and try again."
              : "Nothing was changed. Check your connection and try again."}
          </p>
        </Alert>
      )}

      {phase === "done" && kind === "ACCESS" && (
        <Alert tone="ok" icon={PATHS.check} role="status">
          <p>
            <strong>The access copy is ready.</strong>
          </p>
          <p>
            Available until {when(view.expiresAt)}. Send it to {person.split(" ")[0]}{" "}
            yourself, by a channel you trust.
          </p>
        </Alert>
      )}
      {phase === "done" && kind === "ERASURE" && (
        <Alert tone="ok" icon={PATHS.check} role="status">
          <p>
            <strong>The erasure is complete.</strong>
          </p>
          <p>Their personal details have been removed or anonymised. This cannot be undone.</p>
        </Alert>
      )}
      {phase === "expired" && (
        <Alert tone="warning" icon={PATHS.warn} role="status">
          <p>
            <strong>This access copy has expired.</strong>
          </p>
          <p>
            Download links last 24 hours and the file has been deleted. Start a new
            access copy to get a fresh one.
          </p>
        </Alert>
      )}
      {phase === "failed" && !retrying && (
        <Alert tone="danger" icon={PATHS.warn} role="alert">
          <p>
            <strong>
              The {kindText === "erasure" ? "erasure" : "access copy"} did not finish.
            </strong>
          </p>
          <p>
            {kind === "ERASURE"
              ? `Something went wrong while ${FAILED_AT_TEXT[view.failure ?? "other"]}, so everything was rolled back. Nothing about ${person} was changed${view.confirmEmail ? " and they can still sign in" : ""}. Try again; if it keeps failing, quote reference ${view.reference} to whoever looks after your Open Task setup.`
              : `${ACCESS_FAILURE_TEXT} Try again; if it keeps failing, quote reference ${view.reference} to whoever looks after your Open Task setup.`}
          </p>
          <button
            ref={opener}
            className="btn btn-primary"
            type="button"
            onClick={tryAgain}
          >
            Try again
          </button>
        </Alert>
      )}

      <section
        className="xp-card"
        aria-busy={phase === "preparing" || undefined}
        aria-label={`Request ${view.reference}`}
      >
        <div className="xp-head">
          <h2>
            {phase === "preparing"
              ? kind === "ERASURE"
                ? "Erasing"
                : "Preparing"
              : `Request ${view.reference}`}
          </h2>
          <span
            className={`xp-badge ${
              phase === "preparing"
                ? "warn"
                : phase === "failed"
                  ? "bad"
                  : phase === "expired"
                    ? "plain"
                    : ""
            }`.trim()}
          >
            {phase === "preparing"
              ? "In progress"
              : phase === "failed"
                ? "Failed"
                : phase === "expired"
                  ? "Expired"
                  : "Done"}
          </span>
        </div>

        {phase === "done" && kind === "ACCESS" && (
          <div className="xp-file">
            <Icon path={PATHS.down} />
            <span className="xp-fn">{view.fileName}</span>
            <span className="xp-muted">{view.sizeText}</span>
            <a className="btn btn-primary" href={`/api/data-requests/${view.id}`}>
              Download
            </a>
          </div>
        )}
        {phase === "expired" && view.fileName && (
          <div className="xp-file gone">
            <span className="xp-fn">{view.fileName}</span>
            <span className="xp-muted">File deleted</span>
          </div>
        )}

        <dl className="xp-kv xp-flush-last">
          {phase === "preparing" && (
            <>
              <dt>Request</dt>
              <dd>
                {view.reference}, {kindText}
              </dd>
            </>
          )}
          {phase !== "preparing" && (
            <>
              <dt>Person</dt>
              <dd>
                {person}, {view.role}
              </dd>
            </>
          )}
          <dt>Run by</dt>
          <dd>{view.runBy}</dd>
          <dt>{phase === "preparing" || phase === "failed" ? "Started" : "Finished"}</dt>
          <dd>
            {phase === "preparing" || phase === "failed"
              ? when(view.startedAt)
              : when(view.finishedAt)}
          </dd>
          {phase === "failed" && (
            <>
              <dt>Stopped</dt>
              <dd>
                {when(view.finishedAt)} while {FAILED_AT_TEXT[view.failure ?? "other"]}
              </dd>
            </>
          )}
          {phase === "done" && kind === "ACCESS" && (
            <>
              <dt>Contains</dt>
              <dd>{view.contains}</dd>
              <dt>Link expires</dt>
              <dd>{when(view.expiresAt)} - sign in as an Admin to download</dd>
            </>
          )}
          {phase === "expired" && (
            <>
              <dt>Expired</dt>
              <dd>{when(view.expiresAt)}</dd>
            </>
          )}
          {phase === "done" && kind === "ERASURE" && (
            <>
              <dt>Was</dt>
              <dd>{view.role} (access ended)</dd>
            </>
          )}
        </dl>

        {phase === "preparing" && kind === "ACCESS" && (
          <>
            <div
              className="xp-prog"
              role="progressbar"
              aria-label="Access copy progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={view.progress}
            >
              <span style={{ width: `${view.progress}%` }} />
            </div>
            <AccessSteps step={view.step} person={person} />
          </>
        )}
        {phase === "preparing" && kind === "ERASURE" && (
          <p className="xp-muted xp-small xp-below">
            <Spinner /> This usually takes a few seconds. Please keep this page open; if you
            leave, the result is shown in the request list.
          </p>
        )}

        {phase === "done" && kind === "ACCESS" && (
          <p className="xp-muted xp-small xp-below">
            Other people&apos;s names appear only where they are part of their records,
            such as the author of a comment on their task.
          </p>
        )}

        {phase === "done" && kind === "ERASURE" && view.summary && (
          <>
            <div className="dr-cols">
              <div className="dr-box gone">
                <h3>Anonymised or removed</h3>
                <ul>
                  {removedLines(view.summary).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
              <div className="dr-box stay">
                <h3>Left in place</h3>
                <ul>
                  {keptLines(view.summary).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            </div>
            <p className="xp-muted xp-small xp-below">
              Backups are not rewritten and age out under the backup retention period.
              Stored inbound email text is added to this list when email capture is switched
              on.
            </p>
          </>
        )}

        {phase === "expired" && (
          <p className="xp-muted xp-small xp-below">
            The record of this request stays. To get the person&apos;s data again, start
            a new request.
          </p>
        )}

        <p className="xp-status" role="status" aria-live="polite">
          {phase === "preparing"
            ? kind === "ERASURE"
              ? `Erasing ${person}.`
              : `Preparing the access copy for ${person}, ${view.progress} percent: ${STEP_TEXT[view.step]}.`
            : phase === "failed"
              ? kind === "ERASURE"
                ? "Erasure failed. Nothing was changed. Try again."
                : "Access copy failed. No download was made. Try again."
              : phase === "expired"
                ? `Access copy expired on ${view.expiresAt ? fullDay(new Date(view.expiresAt)) : ""}.`
                : kind === "ERASURE"
                  ? `Erasure ${view.reference} complete.`
                  : `Access copy ready, ${view.sizeText}, expires ${when(view.expiresAt)}.`}
        </p>
      </section>

      {kind === "ERASURE" && phase === "failed" && view.confirmEmail && (
        <ErasureDialog
          open={asking}
          person={person}
          email={view.confirmEmail}
          busy={retrying}
          problem={dialogProblem}
          onCancel={() => {
            if (!retrying) {
              setAsking(false);
              opener.current?.focus();
            }
          }}
          onConfirm={(typed) => void retryErase(typed)}
        />
      )}
    </div>
  );
}

function AccessSteps({
  step,
  person,
}: {
  step: "gathering" | "writing" | "packing";
  person: string;
}) {
  const order = ["gathering", "writing", "packing"] as const;
  const at = order.indexOf(step);
  const first = person.split(" ")[0];
  const label = {
    gathering: [`Records about ${first} gathered`, `Gathering the records about ${first}`],
    writing: ["Spreadsheets written", "Writing spreadsheets"],
    packing: ["Zip file packed", "Packing the zip file"],
  } as const;
  return (
    <ul className="xp-steps">
      {order.map((name, index) => {
        const state = index < at ? "done" : index === at ? "now" : "todo";
        return (
          <li key={name} className={state}>
            {state === "done" ? (
              <Icon path={PATHS.check} />
            ) : state === "now" ? (
              <Spinner />
            ) : (
              <span className="xp-dot" aria-hidden="true" />
            )}
            {state === "done" ? label[name][0] : label[name][1]}
          </li>
        );
      })}
    </ul>
  );
}
