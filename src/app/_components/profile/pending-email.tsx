"use client";

// A new email address that waits for its link to be opened (E11 S142 mockup states
// 5, 6 and 12): in My profile, and in an Admin's Edit details dialog.
import type { PendingView } from "./view";

export function PendingEmailBox({
  pending,
  own,
  busy,
  onAgain,
  onKeep,
}: {
  pending: PendingView;
  /** The reader's own address, so "you". */
  own: boolean;
  busy: boolean;
  onAgain: () => void;
  onKeep: () => void;
}) {
  return (
    <div className="pfwait" role={own ? "status" : undefined}>
      <p>
        {pending.failed ? (
          <>
            <strong>{pending.email} is waiting to be confirmed.</strong> The email
            with the link was not sent.
          </>
        ) : own ? (
          <>
            <strong>Open the link we sent to {pending.email}.</strong> It works
            until {pending.until}. Until you open it, you sign in with your old
            address.
          </>
        ) : (
          <>
            <strong>{pending.email} is waiting to be confirmed.</strong> The link
            works until {pending.until}.
          </>
        )}
      </p>
      <div className="acts">
        <button
          className="btn btn-secondary btn-small"
          type="button"
          disabled={busy}
          onClick={onAgain}
        >
          Send again
        </button>
        <button
          className="btn btn-secondary btn-small"
          type="button"
          disabled={busy}
          onClick={onKeep}
        >
          {own ? "Keep my old address" : "Keep the old address"}
        </button>
      </div>
    </div>
  );
}
