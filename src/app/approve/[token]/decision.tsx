"use client";

// The decision panel of the no-login page (S44 mockup states 1 to 3 and 6 to
// 15): what the recipient is asked to decide, Approve, Request changes and Add
// comment, and the confirmation once they have. Only the dialog's buttons
// decide; the server checks the link again for each call and refuses a second
// decision. A refusal reloads the page, which then shows what is true.
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  checkBoxComment,
  checkDecisionNote,
  NOTE_MAX_LENGTH,
  type Decision,
} from "@/lib/approval-decision";
import { dueShort } from "@/lib/portal";
import { Modal } from "@/app/(app)/people/modal";
import { useAction } from "@/app/(app)/people/use-action";
import type { LinkedApproval } from "@/server/portal/serialise";
import { commentByLink, decideByLink } from "./actions";
import {
  ClosedPanel,
  decisionTag,
  Source,
  TaskHead,
  Who,
} from "./parts";

const count = (n: number) => n.toLocaleString("en-US");
/** The counter shows once a note passes this many characters. */
const COUNTER_FROM = 4500;

/** A decision made on this page, as the confirmation tells it. */
interface Made {
  result: "approved" | "changes";
  note: string;
  approval: LinkedApproval;
}

interface Posted {
  body: string;
  at: string;
}

export function LinkDecision({
  token,
  approval,
}: {
  token: string;
  approval: LinkedApproval;
}) {
  const [asking, setAsking] = useState<Decision | null>(null);
  const [made, setMade] = useState<Made | null>(null);
  /** Decided by a colleague while this page was open. */
  const [late, setLate] = useState<LinkedApproval | null>(null);
  const [posted, setPosted] = useState<Posted[]>([]);
  const [justPosted, setJustPosted] = useState(false);
  const banner = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (made) banner.current?.focus();
  }, [made]);

  if (late) {
    return (
      <main className="pmain lmain">
        <Who approval={late} verb="viewing" />
        <TaskHead approval={late} state={late.state} />
        <ClosedPanel approval={late} notSaved />
      </main>
    );
  }

  if (made) {
    const approved = made.result === "approved";
    const done = made.approval;
    return (
      <>
        <main className="pmain lmain">
          <div
            className="alert alert-info"
            role="status"
            tabIndex={-1}
            ref={banner}
          >
            <strong>
              {approved ? "Approved. Thank you." : "Changes requested."}
            </strong>
            <p>The team will see this in their task.</p>
          </div>
          <TaskHead approval={done} state={done.state} />
          <section className="panel decide closed" aria-label="Your decision">
            <h2>
              {approved
                ? `Version ${done.version} was approved`
                : `Changes were requested on version ${done.version}`}
            </h2>
            <div className={approved ? "decision approved" : "decision changes"}>
              <p>
                <strong className="tag">{decisionTag(done, made.result)}</strong>
              </p>
              {made.note && <blockquote>{made.note}</blockquote>}
            </div>
            <p className="hint">
              Nothing more is needed from you.{" "}
              {approved
                ? "You can close this page."
                : "The team will send a new version for approval."}
            </p>
          </section>
        </main>
        <footer className="lfoot">
          <p>This link no longer allows any decision.</p>
        </footer>
      </>
    );
  }

  return (
    <>
      <main className="pmain lmain">
        <Who approval={approval} verb="deciding" warn />
        <TaskHead approval={approval} state="waiting" />
        <section
          className="panel decide"
          aria-label="Your decision"
          data-state="waiting"
        >
          <p className="eyebrow">Waiting for your approval</p>
          <h2>Please review version {approval.version}</h2>
          <p className="lede">
            Sent by {approval.sentBy} on {approval.sentAt}.{" "}
            {approval.dueDate === null
              ? "No due date."
              : `Due ${dueShort(approval.dueDate)}.`}{" "}
            Anyone at {approval.viewer.company} can decide.
          </p>
          <Source approval={approval} token={token} />
          {justPosted && (
            <div className="alert alert-info" role="status">
              <strong>Comment posted.</strong>
              <p>
                The team will see it. The request is still waiting for your
                decision.
              </p>
            </div>
          )}
          {posted.map((comment, index) => (
            <div className="decision" key={index}>
              <p>
                <strong>You, by link, {comment.at}:</strong> {comment.body}
              </p>
            </div>
          ))}
          <Actions
            token={token}
            onDecide={setAsking}
            onPosted={(comment) => {
              setPosted((all) => [...all, comment]);
              setJustPosted(true);
            }}
            onTyping={() => setJustPosted(false)}
          />
          <p className="hint">
            Approving or requesting changes closes this request. A comment does
            not.
          </p>
        </section>
      </main>
      <footer className="lfoot">
        <p>
          This link is personal to you and works until the request is decided or
          14 days after it was sent. Please do not forward it.
        </p>
      </footer>
      {asking && (
        <DecisionDialog
          token={token}
          approval={approval}
          decision={asking}
          onClose={() => setAsking(null)}
          onDecided={(next) => {
            setMade(next);
            setAsking(null);
          }}
          onLate={(next) => {
            setLate(next);
            setAsking(null);
          }}
        />
      )}
    </>
  );
}

function Actions({
  token,
  onDecide,
  onPosted,
  onTyping,
}: {
  token: string;
  onDecide: (decision: Decision) => void;
  onPosted: (comment: Posted) => void;
  onTyping: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const { busy, run } = useAction();
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setFailed(false);
    const checked = checkBoxComment(text);
    if (checked.status === "invalid") {
      setError(checked.error);
      return field.current?.focus();
    }
    setError(null);
    void run(
      () => commentByLink(token, { body: text }),
      (result) => {
        if (result.status === "invalid") return setError(result.error);
        if (result.status === "refused") return window.location.reload();
        setText("");
        setOpen(false);
        onPosted(result.comment);
      },
      () => setFailed(true),
    );
  }

  return (
    <>
      <div className="dactions" role="group" aria-label="Your decision">
        <button
          className="btn btn-primary"
          type="button"
          aria-haspopup="dialog"
          onClick={() => onDecide("approve")}
        >
          Approve
        </button>
        <button
          className="btn btn-secondary"
          type="button"
          aria-haspopup="dialog"
          onClick={() => onDecide("changes")}
        >
          Request changes
        </button>
        <button
          className="btn btn-secondary"
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-box`}
          onClick={() => {
            setOpen(!open);
            onTyping();
          }}
        >
          Add comment
        </button>
      </div>
      {open && (
        <form
          id={`${id}-box`}
          className="composer"
          noValidate
          aria-busy={busy || undefined}
          onSubmit={submit}
        >
          <label htmlFor={`${id}-c`}>Your comment for the team</label>
          {failed && (
            <div className="alert alert-danger" role="alert">
              <strong>Your comment was not posted.</strong>
              <p>The text is kept. Try again in a moment.</p>
            </div>
          )}
          <textarea
            ref={field}
            id={`${id}-c`}
            name="comment"
            rows={4}
            value={text}
            disabled={busy}
            data-autofocus
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-e` : `${id}-h`}
            onChange={(event) => {
              setText(event.target.value);
              setError(null);
            }}
          />
          {error && (
            <p className="error-text" id={`${id}-e`}>
              {error}
            </p>
          )}
          <p className="hint" id={`${id}-h`}>
            Sent to the team as a comment marked &quot;by link&quot;. Plain
            text, up to {count(NOTE_MAX_LENGTH)} characters.
          </p>
          <div className="formfoot">
            <button
              className="btn btn-secondary"
              type="button"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                setError(null);
                setFailed(false);
              }}
            >
              Cancel
            </button>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy && <span className="spinner" aria-hidden="true" />}
              {busy ? "Posting..." : failed ? "Try again" : "Post comment"}
            </button>
          </div>
          {busy && (
            <p className="hint" role="status">
              Posting your comment.
            </p>
          )}
        </form>
      )}
    </>
  );
}

function DecisionDialog({
  token,
  approval,
  decision,
  onClose,
  onDecided,
  onLate,
}: {
  token: string;
  approval: LinkedApproval;
  decision: Decision;
  onClose: () => void;
  onDecided: (made: Made) => void;
  onLate: (approval: LinkedApproval) => void;
}) {
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const { busy, run } = useAction();
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const approve = decision === "approve";
  const company = approval.viewer.company;
  const long = [...note].length;

  function submit(event: FormEvent, close: () => void) {
    event.preventDefault();
    if (busy) return;
    setFailed(false);
    const checked = checkDecisionNote(decision, note);
    if (checked.status === "invalid") {
      setError(checked.error);
      return field.current?.focus();
    }
    setError(null);
    void run(
      () => decideByLink(token, approval.id, { decision, note }),
      (result) => {
        if (result.status === "invalid") return setError(result.error);
        if (result.status === "ok" && result.approval) {
          onDecided({
            result: result.result,
            note: note.trim(),
            approval: result.approval,
          });
          return close();
        }
        if (result.status === "decided" && result.approval) {
          return onLate(result.approval);
        }
        // The link stopped working (withdrawn, replaced, expired...): the page
        // itself now tells the neutral truth.
        window.location.reload();
      },
      () => setFailed(true),
    );
  }

  return (
    <Modal
      title={
        approve
          ? `Approve version ${approval.version}?`
          : `Request changes to version ${approval.version}?`
      }
      busy={busy}
      onClose={onClose}
    >
      {(close) => (
        <form noValidate aria-busy={busy || undefined} onSubmit={(event) => submit(event, close)}>
          <div className="lwho">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
            </svg>
            <p>
              Deciding as <strong>{approval.viewer.name}</strong> ({company})
            </p>
          </div>
          <p>
            {approve ? (
              <>
                <strong>{approval.title}</strong> ({approval.key}), version{" "}
                {approval.version}. This closes the request for everyone at{" "}
                {company}.
              </>
            ) : (
              <>
                This closes the request for everyone at {company}. The team will
                be asked to send a new version.
              </>
            )}
          </p>
          {failed && (
            <div className="alert alert-danger" role="alert">
              <strong>
                Your {approve ? "approval" : "request"} was not saved.
              </strong>
              <p>
                Nothing has changed and the request is still waiting. Try again
                in a moment.
              </p>
            </div>
          )}
          <div className="field">
            <label htmlFor={`${id}-n`}>
              {approve ? "Note for the team" : "What should change?"}{" "}
              <span className="muted">
                {approve ? "(optional)" : "(required)"}
              </span>
            </label>
            <textarea
              ref={field}
              id={`${id}-n`}
              name="note"
              rows={5}
              value={note}
              disabled={busy}
              data-autofocus
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}-e` : `${id}-h`}
              aria-required={approve ? undefined : true}
              onChange={(event) => {
                setNote(event.target.value);
                setError(null);
              }}
            />
            {error && (
              <p className="error-text" id={`${id}-e`}>
                {error}
              </p>
            )}
            <p className="hint" id={`${id}-h`}>
              Plain text, up to {count(NOTE_MAX_LENGTH)} characters.{" "}
              {approve
                ? `Your colleagues at ${company} and the team will see it.`
                : "Also shown to your colleagues and the team as a comment."}
              {long > COUNTER_FROM && (
                <>
                  {" "}
                  <span aria-live="polite">
                    {count(long)} of {count(NOTE_MAX_LENGTH)} characters.
                  </span>
                </>
              )}
            </p>
          </div>
          <div className="dfoot">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={close}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy}
              aria-busy={busy || undefined}
            >
              {busy && <span className="spinner" aria-hidden="true" />}
              {busy
                ? approve
                  ? "Approving..."
                  : "Sending..."
                : failed
                  ? "Try again"
                  : approve
                    ? "Approve"
                    : "Request changes"}
            </button>
          </div>
          {busy && (
            <p className="hint" role="status">
              {approve ? "Saving your approval." : "Saving your request."}
            </p>
          )}
        </form>
      )}
    </Modal>
  );
}
