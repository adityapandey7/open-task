"use client";

// The Review decision panel and its two dialogs (S27 mockup). Only offered to
// someone who may decide; the server checks again.
import { useRouter } from "next/navigation";
import { startTransition, useState, type FormEvent } from "react";
import { checkComment } from "@/lib/task-activity";
import type { Decision, StatusPanelView } from "@/server/work/task-status";
import { usePageNotice } from "../../_components/page-notice";
import { Modal } from "../../people/modal";
import { useAction } from "../../people/use-action";
import { decideTaskReview } from "./actions";

type Decide = Extract<NonNullable<StatusPanelView["decision"]>, { kind: "decide" }>;

const CANNOT = "You cannot decide reviews.";

export function ReviewDecision({
  screen,
  taskKey,
  version,
  decision,
  title,
  client,
  statusName,
}: {
  screen: string;
  taskKey: string;
  version: number;
  decision: NonNullable<StatusPanelView["decision"]>;
  title: string;
  client: string | null;
  statusName: string;
}) {
  const [open, setOpen] = useState<Decision | null>(null);

  if (decision.kind === "own") {
    return (
      <section className="panel decide" aria-labelledby="decision-heading">
        <h2 id="decision-heading">Review decision</h2>
        <p>
          You own this task, so you cannot decide on it. Another Manager or an
          Admin can approve it or request changes.
        </p>
      </section>
    );
  }
  return (
    <section className="panel decide" aria-labelledby="decision-heading">
      <h2 id="decision-heading">Review decision</h2>
      <p>
        {decision.sent ?? "This task is under review."} Approve to complete it,
        or request changes with a note.
      </p>
      <div className="srow">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setOpen("approve")}
        >
          Approve
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => setOpen("changes")}
        >
          Request changes
        </button>
      </div>
      {open && (
        <DecisionDialog
          kind={open}
          screen={screen}
          taskKey={taskKey}
          version={version}
          decision={decision}
          title={title}
          client={client}
          statusName={statusName}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

function DecisionDialog({
  kind,
  screen,
  taskKey,
  version,
  decision,
  title,
  client,
  statusName,
  onClose,
}: {
  kind: Decision;
  screen: string;
  taskKey: string;
  version: number;
  decision: Decide;
  title: string;
  client: string | null;
  statusName: string;
  onClose: () => void;
}) {
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [changed, setChanged] = useState(false);
  const { busy, run } = useAction();
  const notify = usePageNotice();
  const router = useRouter();
  const approving = kind === "approve";
  const first = decision.owner.split(" ")[0];
  const target = approving ? decision.approveTo : decision.changesTo;

  // Checked here for speed; the server checks again.
  function problem(): string | null {
    if (note.trim() === "") {
      return approving ? null : `Add a note so ${first} knows what to change.`;
    }
    const checked = checkComment(note);
    return checked.status === "invalid" ? checked.error : null;
  }

  function submit(event: FormEvent, close: () => void) {
    event.preventDefault();
    const found = problem();
    setError(found);
    setFailed(false);
    if (found || !target) return;
    void run(
      () => decideTaskReview(screen, taskKey, version, kind, note),
      (result) => {
        if (result.status === "ok") {
          close();
          return notify({
            tone: "info",
            title: approving
              ? `${taskKey} approved.`
              : `Changes requested on ${taskKey}.`,
            text: `It is now ${result.name}.`,
          });
        }
        if (result.status === "changed") return setChanged(true);
        if (result.status === "invalid") return setError(result.error);
        close();
        notify({
          tone: "danger",
          title: CANNOT,
          text:
            result.status === "denied"
              ? "Only a Manager of this client or an Admin can approve or request changes."
              : "No status is set up for requested changes. Ask an Admin to add one in Settings.",
        });
      },
      () => setFailed(true),
    );
  }

  return (
    <Modal
      title={
        approving ? `Approve ${taskKey}` : `Request changes on ${taskKey}`
      }
      busy={busy}
      onClose={() => {
        // However it was closed, show what is stored: the task is no longer
        // under review.
        if (changed) startTransition(() => router.refresh());
        onClose();
      }}
    >
      {(close) => (
        <form noValidate onSubmit={(event) => submit(event, close)}>
          <p>
            {title}.{client ? ` ${client}.` : ""} Owner:{" "}
            <strong>{decision.owner}</strong>.
          </p>
          {changed && (
            <div className="alert alert-warning" role="status">
              <strong>{taskKey} changed. Showing the latest.</strong> It is no
              longer under review, so it cannot be decided here.
            </div>
          )}
          {failed && (
            <div className="alert alert-danger" role="alert">
              <strong>{taskKey} did not save.</strong> Its status is still{" "}
              {statusName}
              {approving ? "" : " and your note is kept below"}. Try again.
            </div>
          )}
          <label htmlFor="decision-note">
            {approving ? (
              <>
                Note <span className="opt">(optional)</span>
              </>
            ) : (
              <>
                Note for {first} <span className="opt">(required)</span>
              </>
            )}
          </label>
          <textarea
            id="decision-note"
            data-autofocus
            value={note}
            readOnly={busy}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "decision-error" : "decision-hint"}
            onChange={(event) => {
              setNote(event.target.value);
              setError(null);
            }}
          />
          {error ? (
            <p className="error-text" id="decision-error" role="alert">
              <span aria-hidden="true">!</span> {error}
            </p>
          ) : (
            <p className="hint" id="decision-hint">
              Posted as an internal comment. Clients never see it.
            </p>
          )}
          <span className="outcome">
            {target ? (
              <>
                Status will change to <strong>{target}</strong>.
              </>
            ) : (
              <>No status is set up for requested changes.</>
            )}
            {!approving && ` ${decision.owner} sees your note on the task.`}
          </span>
          <div className="dfoot">
            {changed ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={close}
              >
                Close
              </button>
            ) : (
              <>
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
                  disabled={busy || !target}
                >
                  {busy && <span className="spinner" aria-hidden="true" />}
                  {busy ? "Saving…" : approving ? "Approve" : "Request changes"}
                </button>
              </>
            )}
          </div>
        </form>
      )}
    </Modal>
  );
}
