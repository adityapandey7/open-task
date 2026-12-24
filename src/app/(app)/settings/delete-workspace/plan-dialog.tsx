"use client";

// Confirming the deletion (E11 S146 mockup 3 and 4). The Admin types the name of
// the workspace to enable the red button. Focus starts on "Keep the workspace" and
// returns to the opener on close; Escape keeps it; the page behind is inert.
import { useEffect, useId, useRef, useState } from "react";
import { localFullWeekdayDay } from "@/lib/dates";
import { DELETION_WAIT_DAYS, deletionDue, isWorkspaceName } from "@/lib/workspace-deletion";
import { Alert, PATHS, Spinner } from "../data-requests/parts";

export function PlanDialog({
  open,
  workspaceName,
  people,
  busy,
  failed,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  workspaceName: string;
  people: number;
  busy: boolean;
  failed: boolean;
  onCancel: () => void;
  onConfirm: (typed: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const [typed, setTyped] = useState("");
  const [touched, setTouched] = useState(false);
  const [due, setDue] = useState("");
  const title = useId();
  const body = useId();
  const name = useId();
  const hint = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      setTyped("");
      setTouched(false);
      setDue(localFullWeekdayDay(deletionDue(new Date())));
      element.showModal();
      keep.current?.focus();
    }
    if (!open && element.open) element.close();
  }, [open]);

  // The field was locked while it saved, so the focus may have been lost.
  useEffect(() => {
    if (failed) confirm.current?.focus();
  }, [failed]);

  const matches = isWorkspaceName(typed, workspaceName);
  const wrong = touched && typed !== "" && !matches;

  return (
    <dialog
      ref={dialog}
      className="dialog dr-dialog dw-dialog"
      role="alertdialog"
      aria-labelledby={title}
      aria-describedby={body}
      onClose={onCancel}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
    >
      <h2 id={title}>
        Delete {workspaceName} in {DELETION_WAIT_DAYS} days?
      </h2>
      <p id={body}>
        Everything in it is deleted on <strong>{due}</strong>, for{" "}
        {people === 1 ? "everyone" : `all ${people} people`}. Until then any Admin can
        cancel. After that it cannot be undone.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setTouched(true);
          if (matches && !busy) onConfirm(typed);
        }}
      >
        <div className="dr-field">
          <label htmlFor={name}>
            Type <strong>{workspaceName}</strong> to confirm
          </label>
          <input
            id={name}
            autoComplete="off"
            value={typed}
            disabled={busy}
            aria-invalid={wrong || undefined}
            aria-describedby={hint}
            onChange={(event) => setTyped(event.target.value)}
            onBlur={() => setTouched(true)}
          />
          <p id={hint} className={wrong ? "dr-err" : "dr-hint"}>
            {wrong ? "That is not the name of this workspace." : "Must match the name exactly."}
          </p>
        </div>
        {failed && (
          <Alert tone="danger" icon={PATHS.warn} role="alert">
            <p>
              <strong>Nothing was planned.</strong> It could not be saved. Please try again.
            </p>
          </Alert>
        )}
        <div className="dr-dfoot">
          <button
            ref={keep}
            className="btn btn-secondary"
            type="button"
            data-autofocus
            disabled={busy}
            onClick={onCancel}
          >
            Keep the workspace
          </button>
          <button
            ref={confirm}
            className="btn btn-danger"
            type="submit"
            aria-disabled={!matches || busy || undefined}
            aria-busy={busy || undefined}
          >
            {busy ? (
              <>
                <Spinner />
                Saving...
              </>
            ) : (
              "Plan the deletion"
            )}
          </button>
        </div>
      </form>
    </dialog>
  );
}
