"use client";

// A reported "Done" waiting for a person (E10 S86 mockup): the banner on the task
// page with Confirm and Dismiss for the people who may use them, their two
// dialogs, what the reporter and everyone else sees, and the reporter's closable
// outcome notice. The server decides who may; the buttons are only hidden for
// those who cannot use them, and every outcome of a press is said in words.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useEffect, useId, useState, type FormEvent } from "react";
import { checkReportNote, OWN_REVIEW_REASON } from "@/lib/report-confirm";
import type { OpenSubtask } from "@/server/work/task-status";
import type {
  Decided,
  DecideOutcome,
  ReportOutcome,
  ReportView,
} from "@/server/work/report";
import { usePageNotice } from "../../_components/page-notice";
import { Modal } from "../../people/modal";
import { useAction } from "../../people/use-action";
import { TaskIcon } from "../task-icon";
import {
  closeReportNotice,
  confirmTaskReport,
  dismissTaskReport,
  loadReportState,
} from "./actions";
import { openMessage } from "./activity";

export interface Reported {
  by: string;
  you: boolean;
  at: string;
  /** How the report came: the words "email" or "WhatsApp" (E10 S88). */
  via: "email" | "WhatsApp";
}

const first = (name: string) => name.split(" ")[0];

/** What a decision somebody else made first says to the person who pressed second. */
function decidedWords(
  decided: Decided,
  key: string,
): { title: string; text: string } {
  const by = decided.you ? "You" : decided.by;
  if (decided.result === "confirmed") {
    return {
      title: `${by} already confirmed this report at ${decided.at}.`,
      text: `${key} is ${decided.statusName}. You did not change anything.`,
    };
  }
  if (decided.result === "dismissed") {
    return {
      title: `${by} ${decided.you ? "already " : ""}dismissed this report at ${decided.at}.`,
      text: `${key} is still ${decided.statusName} and no longer waiting for confirmation.${
        decided.note ? ` Note: "${decided.note}".` : ""
      } You did not change anything.`,
    };
  }
  return {
    title: `${key} was completed by ${decided.you ? "you" : decided.by} at ${decided.at}.`,
    text: "The Done report is cleared; there is nothing left to confirm.",
  };
}

export function ReportBanner({
  screen,
  taskKey,
  reported,
  view,
  seeHistory,
}: {
  screen: string;
  taskKey: string;
  reported: Reported & { confirmer: string | null };
  /** Null when it could not be read: the banner then offers no buttons. */
  view: ReportView | null;
  seeHistory: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<"confirm" | "dismiss" | null>(null);
  const [gone, setGone] = useState<Decided | null>(null);

  // A page left open: when the person comes back to it, ask whether the report
  // still waits, so that buttons for a report someone else decided do not stay.
  useEffect(() => {
    if (!view || gone) return;
    let live = true;
    async function check() {
      try {
        const state = await loadReportState(screen, taskKey);
        if (live && state.status === "gone") setGone(state.decided);
      } catch {
        // Read only: nothing to say if it cannot be asked.
      }
    }
    const onFocus = () => void check();
    window.addEventListener("focus", onFocus);
    return () => {
      live = false;
      window.removeEventListener("focus", onFocus);
    };
  }, [screen, taskKey, view, gone]);

  if (gone) {
    const words = decidedWords(gone, taskKey);
    return (
      <div className="alert alert-info er-marker" role="status">
        <TaskIcon name="info" />
        <div>
          <p>
            <strong>{words.title}</strong> {words.text}
          </p>
          <div className="actions">
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={() => startTransition(() => router.refresh())}
            >
              Show latest
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Nobody can decide: the reporter is the only Admin and the client has no Manager.
  if (view?.nobody) {
    return (
      <div className="alert alert-warning er-marker" role="note">
        <TaskIcon name="warn" />
        <div>
          <p>
            <strong>Reported done by {reported.via}, but nobody can confirm it.</strong>{" "}
            {reported.you ? "You" : reported.by} replied &quot;Done&quot; on {reported.at}
            {reported.you ? ", and you cannot confirm your own report" : ""}. There is no
            other Admin{view.client ? ` and ${view.client} has no Manager` : ""}. Invite an
            Admin, or assign a Manager to the client, and they can confirm it here.
          </p>
          {(view.isAdmin || (view.canOpenClient && view.clientId)) && (
            <div className="actions">
              {view.isAdmin && (
                <Link className="btn btn-secondary btn-small" href="/people">
                  People
                </Link>
              )}
              {view.canOpenClient && view.clientId && view.client && (
                <Link className="btn btn-secondary btn-small" href={`/clients/${view.clientId}`}>
                  {view.client}
                </Link>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // The message itself for those who may read it, else the History entry.
  const messageId = view?.messageId;
  const source = messageId ? (
    <button
      type="button"
      className="btn btn-link btn-small"
      onClick={(event) => openMessage({ messageId, from: event.currentTarget })}
    >
      {reported.via === "WhatsApp" ? "View message" : "View reply"}
    </button>
  ) : (
    <Link href={seeHistory}>See History</Link>
  );

  if (view && view.ability.kind === "buttons") {
    const { ability } = view;
    const reasonId = `${taskKey}-confirm-why`;
    const ownReview = ability.off === OWN_REVIEW_REASON;
    return (
      <>
      <div className="alert alert-warning er-marker" role="region" aria-label="Reported done, needs confirmation">
        <TaskIcon name="flag" />
        <div>
          <p>
            <strong>Reported done by {reported.via}, waiting for confirmation.</strong> {reported.by}{" "}
            replied &quot;Done&quot; on {reported.at}.{" "}
            {ability.approves
              ? ownReview
                ? `${taskKey} is Under review and you own it, so you cannot decide its review. ${
                    view.who ? `${view.who} can confirm. ` : ""
                  }You can still dismiss the report. `
                : `${taskKey} is Under review, so confirming also approves the review. `
              : "Nothing has been closed until you decide. "}
            {source}
          </p>
          <div className="actions">
            <button
              type="button"
              className="btn btn-primary btn-small"
              aria-disabled={ability.off !== null}
              aria-describedby={ability.off ? reasonId : undefined}
              onClick={() => ability.off === null && setOpen("confirm")}
            >
              {ability.label}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={() => setOpen("dismiss")}
            >
              Dismiss
            </button>
          </div>
          {ability.off && (
            <p className="small muted er-why" id={reasonId}>
              <TaskIcon name="lock" /> {ability.off}
            </p>
          )}
        </div>
      </div>
      {open === "confirm" && (
        <ConfirmDialog
          screen={screen}
          taskKey={taskKey}
          view={view}
          reported={reported}
          label={ability.label}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "dismiss" && (
        <DismissDialog
          screen={screen}
          taskKey={taskKey}
          view={view}
          reported={reported}
          onClose={() => setOpen(null)}
        />
      )}
      </>
    );
  }

  // Everyone else: the reporter, and anyone who may see the task but not decide it.
  return (
    <div
      className={reported.you ? "alert alert-warning er-marker" : "alert er-marker er-calm"}
      role="note"
    >
      <TaskIcon name={reported.you ? "flag" : "lock"} />
      <div>
        <p>
          <strong>Reported done by {reported.via}, waiting for confirmation.</strong>{" "}
          {reported.you
            ? `You replied "Done" on ${reported.at}. The task is still open${
                reported.confirmer ? ` until ${reported.confirmer} confirms it in the app` : ""
              }.`
            : view?.who
              ? `${reported.by} replied "Done" on ${reported.at}. ${view.who} can confirm or dismiss it. You cannot.`
              : `${reported.by} replied "Done" on ${reported.at}. Nothing has been closed.`}{" "}
          {source}
        </p>
      </div>
    </div>
  );
}

/** What Confirm and Dismiss share: a note, a saving state and the ways a press can end. */
function useDecision<T extends DecideOutcome>(
  view: ReportView,
  reported: Reported,
  done: (result: Extract<T, { status: "ok" }>) => { title: string; text: string },
  onClose: () => void,
) {
  const router = useRouter();
  const notify = usePageNotice();
  const { busy, run } = useAction();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [decided, setDecided] = useState<Decided | null>(null);
  const [denied, setDenied] = useState(false);

  function checkNote(): boolean {
    const checked = checkReportNote(note);
    if (checked.status === "invalid") {
      setError(checked.error);
      return false;
    }
    return true;
  }

  function leave() {
    // However it closed, show what is stored: it may have changed meanwhile.
    if (decided || denied) startTransition(() => router.refresh());
    onClose();
  }

  return {
    busy,
    run,
    note,
    setNote: (value: string) => {
      setNote(value);
      setError(null);
    },
    error,
    setError,
    failed,
    setFailed,
    decided,
    setDecided,
    denied,
    setDenied,
    checkNote,
    leave,
    succeed(result: Extract<T, { status: "ok" }>, close: () => void) {
      close();
      notify({ tone: "done", icon: "ok", ...done(result) });
    },
    reporterFirst: first(reported.by),
    view,
  };
}

function ConfirmDialog({
  screen,
  taskKey,
  view,
  reported,
  label,
  onClose,
}: {
  screen: string;
  taskKey: string;
  view: ReportView;
  reported: Reported;
  label: string;
  onClose: () => void;
}) {
  const noteId = useId();
  const [version, setVersion] = useState(view.version);
  const [statusName, setStatusName] = useState(view.statusName);
  const [changed, setChanged] = useState<string | null | false>(false);
  const [open, setOpen] = useState<OpenSubtask[] | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const state = useDecision<Extract<DecideOutcome, { status: "ok" }>>(
    view,
    reported,
    (result) => ({
      title: `${taskKey} confirmed and completed.`,
      text: `${result.reporter} is told.${
        result.openSubtasks
          ? ` ${result.openSubtasks} ${result.openSubtasks === 1 ? "subtask is" : "subtasks are"} still open.`
          : ""
      }`,
    }),
    onClose,
  );
  const approving = label !== "Confirm and complete";

  function submit(event: FormEvent, close: () => void) {
    event.preventDefault();
    state.setFailed(false);
    if (!state.checkNote()) return;
    void state.run(
      () => confirmTaskReport(screen, taskKey, version, state.note, open !== null),
      (result) => {
        switch (result.status) {
          case "ok":
            return state.succeed(result, close);
          case "decided":
            return state.setDecided(result);
          case "changed":
            setVersion(result.version);
            setStatusName(result.statusName);
            return setChanged(result.summary);
          case "open-subtasks":
            return setOpen(result.open);
          case "blocked":
            return setBlocked(
              result.reason === "client"
                ? "This task is waiting for the client's decision."
                : "You cannot approve your own task.",
            );
          case "invalid":
            return state.setError(result.error);
          default:
            return state.setDenied(true);
        }
      },
      () => state.setFailed(true),
    );
  }

  const words = state.decided ? decidedWords(state.decided, taskKey) : null;
  return (
    <Modal title={`Confirm ${reported.by}'s report on ${taskKey}`} busy={state.busy} onClose={state.leave}>
      {(close) => (
        <form className="rp-dlg" noValidate onSubmit={(event) => submit(event, close)} aria-busy={state.busy}>
          {words ? (
            <>
              <div className="alert alert-warning withicon" role="status">
                <TaskIcon name="info" />
                <div>
                  <strong>{words.title}</strong> {words.text}
                </div>
              </div>
              <div className="dfoot">
                <button type="button" className="btn btn-primary" onClick={close}>
                  Close and show latest
                </button>
              </div>
            </>
          ) : state.denied ? (
            <>
              <div className="alert alert-danger withicon" role="alert">
                <TaskIcon name="warn" />
                <div>
                  <strong>Nothing was changed.</strong> You no longer have permission to
                  confirm or dismiss reports on this task. Reload to see what you can do now.
                </div>
              </div>
              <div className="dfoot">
                <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
                  Reload
                </button>
              </div>
            </>
          ) : (
            <>
              <p>
                {view.title}.{view.client ? ` ${view.client}.` : ""} {reported.by} replied
                &quot;Done&quot; by {reported.via} on {reported.at}.
                {approving && (
                  <>
                    {" "}
                    The task is <strong>Under review</strong>; you may decide the review.
                  </>
                )}
              </p>
              {changed !== false && (
                <div className="alert alert-warning withicon" role="status">
                  <TaskIcon name="warn" />
                  <div>
                    <strong>{taskKey} changed. Showing the latest.</strong>{" "}
                    {changed ?? ""} The report is still waiting. Check it, then confirm again.
                  </div>
                </div>
              )}
              {blocked && (
                <div className="alert alert-danger withicon" role="alert">
                  <TaskIcon name="warn" />
                  <div>
                    <strong>Nothing was changed.</strong> {blocked}
                  </div>
                </div>
              )}
              {state.failed && (
                <div className="alert alert-danger withicon" role="alert">
                  <TaskIcon name="warn" />
                  <div>
                    <strong>{taskKey} did not save.</strong> Its status is still {statusName} and
                    the report is still waiting. Your note is kept below. Try again.
                  </div>
                </div>
              )}
              {open && (
                <div className="alert alert-warning withicon" role="status">
                  <TaskIcon name="warn" />
                  <div>
                    <strong>
                      {open.length} {open.length === 1 ? "subtask is" : "subtasks are"} still open.
                    </strong>{" "}
                    {open.length === 1 ? "It stays" : "They stay"} open when {taskKey} is completed.
                    <ul>
                      {open.map((one) => (
                        <li key={one.key}>
                          {one.key} {one.title}, {one.owner}, {one.status}
                          {one.due ? `, due ${one.due}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
              <label htmlFor={noteId}>
                Note <span className="opt">(optional)</span>
              </label>
              <textarea
                id={noteId}
                data-autofocus
                value={state.note}
                readOnly={state.busy}
                aria-invalid={state.error ? true : undefined}
                aria-describedby={state.error ? `${noteId}-error` : `${noteId}-hint`}
                onChange={(event) => state.setNote(event.target.value)}
              />
              {state.error ? (
                <p className="error-text" id={`${noteId}-error`} role="alert">
                  <TaskIcon name="warn" size={16} /> {state.error}
                </p>
              ) : (
                <p className="hint" id={`${noteId}-hint`}>
                  Saved in History. Internal: Clients never see it.
                </p>
              )}
              <span className="outcome">
                Status will change from <strong>{statusName}</strong> to{" "}
                <strong>{view.doneName}</strong>.{" "}
                {approving
                  ? `History records the review approval and that you confirmed ${first(reported.by)}'s report, and ${first(reported.by)} is told.`
                  : `History records that you confirmed ${first(reported.by)}'s report, and ${first(reported.by)} is told.`}
              </span>
              <div className="dfoot sidebyside">
                <button type="button" className="btn btn-secondary" disabled={state.busy} onClick={close}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={state.busy}>
                  {state.busy && <span className="spinner" aria-hidden="true" />}
                  {state.busy
                    ? "Saving…"
                    : open
                      ? "Complete anyway"
                      : state.failed
                        ? "Try again"
                        : label}
                </button>
              </div>
            </>
          )}
        </form>
      )}
    </Modal>
  );
}

function DismissDialog({
  screen,
  taskKey,
  view,
  reported,
  onClose,
}: {
  screen: string;
  taskKey: string;
  view: ReportView;
  reported: Reported;
  onClose: () => void;
}) {
  const noteId = useId();
  const state = useDecision<Extract<DecideOutcome, { status: "ok" }>>(
    view,
    reported,
    (result) => ({
      title: "Report dismissed.",
      text: `${taskKey} is still ${result.name}. ${result.reporter} is told.`,
    }),
    onClose,
  );

  function submit(event: FormEvent, close: () => void) {
    event.preventDefault();
    state.setFailed(false);
    if (!state.checkNote()) return;
    void state.run(
      () => dismissTaskReport(screen, taskKey, state.note),
      (result) => {
        switch (result.status) {
          case "ok":
            return state.succeed(result, close);
          case "decided":
            return state.setDecided(result);
          case "invalid":
            return state.setError(result.error);
          default:
            return state.setDenied(true);
        }
      },
      () => state.setFailed(true),
    );
  }

  const words = state.decided ? decidedWords(state.decided, taskKey) : null;
  const who = state.reporterFirst;
  return (
    <Modal title={`Dismiss ${reported.by}'s report on ${taskKey}`} busy={state.busy} onClose={state.leave}>
      {(close) => (
        <form className="rp-dlg" noValidate onSubmit={(event) => submit(event, close)} aria-busy={state.busy}>
          {words ? (
            <>
              <div className="alert alert-warning withicon" role="status">
                <TaskIcon name="info" />
                <div>
                  <strong>{words.title}</strong> {words.text}
                </div>
              </div>
              <div className="dfoot">
                <button type="button" className="btn btn-primary" onClick={close}>
                  Close and show latest
                </button>
              </div>
            </>
          ) : state.denied ? (
            <>
              <div className="alert alert-danger withicon" role="alert">
                <TaskIcon name="warn" />
                <div>
                  <strong>Nothing was changed.</strong> You no longer have permission to
                  confirm or dismiss reports on this task. Reload to see what you can do now.
                </div>
              </div>
              <div className="dfoot">
                <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
                  Reload
                </button>
              </div>
            </>
          ) : (
            <>
              <p>
                {view.title}. {reported.by} replied &quot;Done&quot; by {reported.via} on {reported.at}.
              </p>
              {state.failed && (
                <div className="alert alert-danger withicon" role="alert">
                  <TaskIcon name="warn" />
                  <div>
                    <strong>{taskKey} did not save.</strong> The report is still waiting and your
                    note is kept below. Try again.
                  </div>
                </div>
              )}
              <label htmlFor={noteId}>
                Note for {who} <span className="opt">(optional)</span>
              </label>
              <textarea
                id={noteId}
                data-autofocus
                value={state.note}
                readOnly={state.busy}
                aria-invalid={state.error ? true : undefined}
                aria-describedby={state.error ? `${noteId}-error` : `${noteId}-hint`}
                onChange={(event) => state.setNote(event.target.value)}
              />
              {state.error ? (
                <p className="error-text" id={`${noteId}-error`} role="alert">
                  <TaskIcon name="warn" size={16} /> {state.error}
                </p>
              ) : (
                <p className="hint" id={`${noteId}-hint`}>
                  {who} sees this in the notification and in History. Internal: Clients never see
                  it.
                </p>
              )}
              <span className="outcome">
                {taskKey} stays <strong>{view.statusName}</strong>. The Reported done flag is
                removed. {who} can report it done again by {reported.via}.
              </span>
              <div className="dfoot sidebyside">
                <button type="button" className="btn btn-secondary" disabled={state.busy} onClick={close}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={state.busy}>
                  {state.busy && <span className="spinner" aria-hidden="true" />}
                  {state.busy ? "Saving…" : state.failed ? "Try again" : "Dismiss report"}
                </button>
              </div>
            </>
          )}
        </form>
      )}
    </Modal>
  );
}

/** What the reporter is told on the task page after a decision, until they close it. */
export function ReportOutcomeNotice({
  screen,
  outcome,
}: {
  screen: string;
  outcome: ReportOutcome;
}) {
  const [closed, setClosed] = useState(false);
  if (closed) return null;
  const confirmed = outcome.result === "confirmed";
  return (
    <div
      className={confirmed ? "alert alert-info er-marker" : "alert alert-warning er-marker"}
      role="status"
    >
      <TaskIcon name={confirmed ? "ok" : "info"} />
      <div>
        <p>
          <strong>
            {outcome.by} {confirmed ? "confirmed" : "dismissed"} your report.
          </strong>{" "}
          {confirmed
            ? `${outcome.key} is ${outcome.statusName} (${outcome.at}).`
            : `${outcome.key} is still open (${outcome.statusName}).`}
          {outcome.note ? ` Note: "${outcome.note}".` : ""}
          {confirmed ? "" : ' Reply "Done" to a notification when it is finished.'}
        </p>
        <div className="actions">
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => {
              setClosed(true);
              void closeReportNotice(screen, outcome.id).catch(() => {});
            }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
