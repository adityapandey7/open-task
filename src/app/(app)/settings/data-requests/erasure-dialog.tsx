"use client";

// The erasure confirmation (E11 S93 mockup states 5 and 6): what is anonymised,
// what stays, and that it cannot be undone. The Admin types the person's exact
// email to enable the red button. Focus starts on Cancel (the safe action) and
// returns to the opener on close; Escape cancels; the page behind is inert.
import { useEffect, useId, useRef, useState } from "react";
import { emailMatches } from "@/lib/data-requests";
import { Spinner } from "./parts";

export function ErasureDialog({
  open,
  person,
  email,
  busy,
  problem,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  /** The name shown in the title and on the button. */
  person: string;
  email: string;
  busy: boolean;
  /** Why the last try did not go, in words. */
  problem: string | null;
  onCancel: () => void;
  onConfirm: (typed: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [typed, setTyped] = useState("");
  const [touched, setTouched] = useState(false);
  const title = useId();
  const body = useId();
  const hint = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      setTyped("");
      setTouched(false);
      element.showModal();
      cancel.current?.focus();
    }
    if (!open && element.open) element.close();
  }, [open]);

  const matches = emailMatches(typed, email);
  const wrong = touched && typed !== "" && !matches;

  return (
    <dialog
      ref={dialog}
      className="dialog dr-dialog"
      role="alertdialog"
      aria-labelledby={title}
      aria-describedby={body}
      onClose={onCancel}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
    >
      <h2 id={title}>Erase {person}? This cannot be undone.</h2>
      <div id={body}>
        <h3>Anonymised or removed</h3>
        <ul>
          <li>
            Name, email and phone are replaced. They can no longer sign in, and their
            sessions end now.
          </li>
          <li>Comments and task descriptions they wrote are redacted.</li>
          <li>
            Their notifications are deleted, and WhatsApp messages still queued for them
            are skipped.
          </li>
          <li>
            Their name and email are cleared from invitations, sent-email records and
            imported spreadsheet cells.
          </li>
        </ul>
        <h3>Stays as it is</h3>
        <ul>
          <li>
            Tasks, projects, statuses and the activity history. Their name shows as
            &quot;Erased person&quot; so the history still reads correctly.
          </li>
          <li>Other people&apos;s comments that mention them. They are left as written.</li>
          <li>Uploaded files, and this request&apos;s audit record (with no personal data).</li>
        </ul>
        <p className="dr-fine">
          Backups are not rewritten; they age out under the backup retention period.
        </p>
      </div>
      <div className="dr-field">
        <label htmlFor="dr-confirm">
          Type <strong>{email}</strong> to confirm
        </label>
        <input
          id="dr-confirm"
          autoComplete="off"
          value={typed}
          disabled={busy}
          aria-invalid={wrong || undefined}
          aria-describedby={hint}
          onChange={(event) => setTyped(event.target.value)}
          onBlur={() => setTouched(true)}
        />
        <p id={hint} className={wrong ? "dr-err" : "dr-hint"}>
          {wrong ? "That is not their email." : "Must match their email exactly."}
        </p>
      </div>
      {problem && (
        <p className="dr-err" role="alert">
          {problem}
        </p>
      )}
      <div className="dr-dfoot">
        <button
          ref={cancel}
          className="btn btn-secondary"
          type="button"
          data-autofocus
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          className="btn btn-danger"
          type="button"
          aria-disabled={!matches || busy || undefined}
          aria-busy={busy || undefined}
          onClick={() => {
            if (matches && !busy) onConfirm(typed);
          }}
        >
          {busy ? (
            <>
              <Spinner />
              Erasing...
            </>
          ) : (
            `Erase ${person}`
          )}
        </button>
      </div>
    </dialog>
  );
}
