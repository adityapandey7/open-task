"use client";

// The decision panel of the task page (S37 mockup states 1 to 30): what the
// client is asked to decide, the three actions (Approve, Request changes, Add
// comment) and, once decided, the record. Decisions are made by the server,
// which refuses a second one; this only asks and reports.
import { useRouter } from "next/navigation";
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
import type { PortalDecisionPanel } from "@/server/portal/read";
import { Source } from "../../approvals/source";
import { decideApproval, postComment } from "./actions";

interface Props {
  screen: string;
  taskKey: string;
  taskTitle: string;
  workspaceName: string;
  companyName: string;
  panel: PortalDecisionPanel;
}

type Result = Awaited<ReturnType<typeof decideApproval>>;
/** A decision the server refused without writing anything. */
type Refusal = Extract<
  Result,
  { status: "decided" | "replaced" | "gone" | "denied" }
>;

/** The request a dialog was opened for, as it was then. */
interface Asked {
  decision: Decision;
  id: string;
  version: number;
}

const count = (n: number) => n.toLocaleString("en-US");

export function DecisionPanel({
  screen,
  taskKey,
  taskTitle,
  workspaceName,
  companyName,
  panel,
}: Props) {
  const { approval, replaced } = panel;
  const router = useRouter();
  const [asking, setAsking] = useState<Asked | null>(null);
  const [just, setJust] = useState<"approved" | "changes" | null>(null);
  const [commented, setCommented] = useState(false);
  const banner = useRef<HTMLDivElement>(null);

  // Focus moves to the confirmation once the record has replaced the actions.
  useEffect(() => {
    if (just && approval.state !== "waiting") banner.current?.focus();
  }, [just, approval.state]);

  const waiting = approval.state === "waiting";
  return (
    <section
      className="panel decide col1"
      aria-label="Your decision"
      data-state={approval.state}
    >
      {just && !waiting && (
        <div
          className="alert alert-info"
          role="status"
          tabIndex={-1}
          ref={banner}
        >
          <strong>
            {just === "approved" ? "Approved. Thank you." : "Changes requested."}
          </strong>{" "}
          The team will see this in their task.
        </div>
      )}
      {commented && waiting && (
        <div className="alert alert-info" role="status">
          <strong>Comment posted.</strong> The request is still waiting for your
          decision.
        </div>
      )}
      {waiting ? (
        <>
          <p className="eyebrow">Waiting for your approval</p>
          <h2>Please review version {approval.version}</h2>
          <p className="lede">
            Sent by {approval.sentBy} on {approval.sentAt}.{" "}
            {approval.dueDate === null
              ? "No due date."
              : `Due ${dueShort(approval.dueDate)}.`}{" "}
            Anyone at {companyName} can decide.
          </p>
          {replaced !== null && (
            <div className="alert alert-info" role="status">
              Version {replaced} was replaced by version {approval.version}.
              Please review the latest.
            </div>
          )}
          <Source item={approval} workspaceName={workspaceName} />
          <Actions
            screen={screen}
            taskKey={taskKey}
            onDecide={(decision) =>
              setAsking({
                decision,
                id: approval.id,
                version: approval.version,
              })
            }
            onPosted={() => {
              setCommented(true);
              router.refresh();
            }}
            onTyping={() => setCommented(false)}
          />
          <p className="hint">
            Approving or requesting changes closes this request. A comment does
            not.
          </p>
        </>
      ) : approval.state === "approved" || approval.state === "changes" ? (
        <Record approval={approval} />
      ) : (
        <>
          <h2>This request is no longer waiting.</h2>
          <p>
            {approval.state === "withdrawn" ? (
              <>
                The team withdrew the request for version {approval.version}
                {approval.withdrawnAt && (
                  <>
                    {" "}
                    on <span className="pdate">{approval.withdrawnAt}</span>
                  </>
                )}
                . You will see it here again if they send it back for your
                approval.
              </>
            ) : (
              `Version ${approval.version} was replaced by a newer version.`
            )}
          </p>
        </>
      )}
      {/* Kept open when the request stops waiting under it: it says why. */}
      {asking && (
        <DecisionDialog
          screen={screen}
          taskKey={taskKey}
          taskTitle={taskTitle}
          companyName={companyName}
          asked={asking}
          onClose={() => setAsking(null)}
          onDecided={(result) => {
            setJust(result);
            setAsking(null);
          }}
          onRefresh={() => router.refresh()}
        />
      )}
    </section>
  );
}

/** What was decided, and by whom (the panel keeps the record at the top). */
function Record({
  approval,
}: {
  approval: PortalDecisionPanel["approval"];
}) {
  const { decision } = approval;
  if (!decision) return null;
  const approved = approval.state === "approved";
  return (
    <>
      <h2>
        {approved
          ? `Version ${approval.version} was approved`
          : decision.you
            ? `You asked for changes to version ${approval.version}`
            : `Changes were requested on version ${approval.version}`}
      </h2>
      <div className={approved ? "decision approved" : "decision changes"}>
        <p>
          <strong className="tag">
            {approved ? "Approved" : "Changes requested"} by {decision.by}
            {decision.you && " (you)"}, {decision.at}
          </strong>
        </p>
        {decision.note && <blockquote>{decision.note}</blockquote>}
      </div>
      <p className="hint">
        The team will see this in their task.{" "}
        {approved
          ? "Nothing more is needed from you."
          : "When they send a new version it will appear here for your decision."}
      </p>
    </>
  );
}

function Actions({
  screen,
  taskKey,
  onDecide,
  onPosted,
  onTyping,
}: {
  screen: string;
  taskKey: string;
  onDecide: (decision: Decision) => void;
  onPosted: () => void;
  onTyping: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const { busy, run } = useAction();
  const id = useId();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setFailed(false);
    const checked = checkBoxComment(text);
    if (checked.status === "invalid") return setError(checked.error);
    setError(null);
    void run(
      () => postComment(screen, taskKey, { body: text }),
      (result) => {
        if (result.status === "invalid") return setError(result.error);
        if (result.status === "denied") return window.location.reload();
        setText("");
        setOpen(false);
        onPosted();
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
        <form id={`${id}-box`} className="cbox" noValidate onSubmit={submit}>
          <label htmlFor={`${id}-c`}>Your comment</label>
          <textarea
            id={`${id}-c`}
            name="comment"
            rows={4}
            value={text}
            disabled={busy}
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
            Sent to the team. It does not approve or request changes; the
            request stays open. Plain text, up to {count(NOTE_MAX_LENGTH)}{" "}
            characters.
          </p>
          {failed && (
            <div className="alert alert-danger" role="alert">
              Your comment was not posted. Try again in a moment.
            </div>
          )}
          <div className="actions">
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
              {busy ? "Posting" : "Post comment"}
            </button>
          </div>
        </form>
      )}
    </>
  );
}

function DecisionDialog({
  screen,
  taskKey,
  taskTitle,
  companyName,
  asked,
  onClose,
  onDecided,
  onRefresh,
}: {
  screen: string;
  taskKey: string;
  taskTitle: string;
  companyName: string;
  asked: Asked;
  onClose: () => void;
  onDecided: (result: "approved" | "changes") => void;
  onRefresh: () => void;
}) {
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const { busy, run } = useAction();
  const id = useId();
  const { decision } = asked;
  const approval = { id: asked.id, version: asked.version };
  const approve = decision === "approve";

  function submit(event: FormEvent, close: () => void) {
    event.preventDefault();
    if (busy) return;
    setFailed(false);
    const checked = checkDecisionNote(decision, note);
    if (checked.status === "invalid") return setError(checked.error);
    setError(null);
    void run(
      () => decideApproval(screen, taskKey, approval.id, { decision, note }),
      (result) => {
        if (result.status === "invalid") return setError(result.error);
        if (result.status === "ok") {
          // The page behind has already been refreshed by the action.
          onDecided(result.result);
          return close();
        }
        setRefusal(result);
      },
      () => setFailed(true),
    );
  }

  const title = refusal
    ? refusal.status === "decided"
      ? "This was already decided"
      : refusal.status === "replaced"
        ? "This version was replaced"
        : "This request is no longer waiting"
    : approve
      ? `Approve version ${approval.version}?`
      : `Request changes to version ${approval.version}?`;

  return (
    <Modal title={title} busy={busy} onClose={onClose}>
      {(close) =>
        refusal ? (
          <div>
            {refusal.status === "decided" && (
              <>
                <p>
                  <strong>Someone from your company already decided.</strong>{" "}
                  Your {approve ? "approval" : "request"} was not saved.
                </p>
                <div
                  className={
                    refusal.result === "approved"
                      ? "decision approved"
                      : "decision changes"
                  }
                >
                  <p>
                    <strong className="tag">
                      {refusal.result === "approved"
                        ? "Approved"
                        : "Changes requested"}{" "}
                      by {refusal.by}
                      {refusal.you && " (you)"}, {refusal.at}
                    </strong>
                  </p>
                </div>
              </>
            )}
            {refusal.status === "replaced" && (
              <>
                <p>
                  <strong>
                    Version {refusal.version} was replaced by a newer version.
                  </strong>
                </p>
                <p>
                  Your decision was not saved.
                  {refusal.latest && (
                    <>
                      {` ${refusal.latest.by} sent version ${refusal.latest.version} on `}
                      <span className="pdate">{refusal.latest.at}</span>.
                    </>
                  )}
                </p>
              </>
            )}
            {(refusal.status === "gone" || refusal.status === "denied") && (
              <p>
                Your decision was not saved. The team may have withdrawn the
                request.
              </p>
            )}
            <div className="dfoot">
              <button
                type="button"
                className="btn btn-primary"
                data-autofocus
                onClick={() => {
                  onRefresh();
                  close();
                }}
              >
                {refusal.status === "replaced" && refusal.latest
                  ? `Review version ${refusal.latest.version}`
                  : "Close and show the latest"}
              </button>
            </div>
          </div>
        ) : (
          <form noValidate onSubmit={(event) => submit(event, close)}>
            <p>
              {taskTitle} ({taskKey}), version {approval.version}.{" "}
              {approve
                ? `This closes the request for everyone at ${companyName}.`
                : "This closes the request and sends the task back to the team."}
            </p>
            {failed && (
              <div className="alert alert-danger" role="alert">
                <strong>
                  Your {approve ? "approval" : "request"} was not saved.
                </strong>{" "}
                Nothing has changed and the request is still waiting. Try again
                in a moment.
              </div>
            )}
            <div className="field">
              <label htmlFor={`${id}-n`}>
                {approve ? "Note for the team" : "What needs to change?"}{" "}
                <span className="muted">
                  {approve ? "(optional)" : "(required)"}
                </span>
              </label>
              <textarea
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
                Plain text, up to {count(NOTE_MAX_LENGTH)} characters. Your
                colleagues at {companyName} and the team will see it.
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
                    ? "Approving"
                    : "Sending"
                  : approve
                    ? "Approve"
                    : "Request changes"}
              </button>
            </div>
          </form>
        )
      }
    </Modal>
  );
}
