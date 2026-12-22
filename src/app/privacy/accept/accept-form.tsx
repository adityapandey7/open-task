"use client";

// The tick box and buttons of the privacy notice gate (S92 mockup states 1 to 4).
// Accept and continue is aria-disabled, not disabled, until the box is ticked, so
// it can still be focused and explain itself in the status line. Nothing is let
// through until the server has written the record.
import { useId, useState } from "react";
import { useAction } from "@/app/(app)/people/use-action";
import { Busy } from "@/app/_components/ui";
import { SignOutFailed, useSignOut } from "@/app/_components/use-sign-out";
import { acceptNotice } from "./actions";

export function AcceptForm({
  version,
  updated,
  next,
}: {
  /** The first page of someone who just signed up or joined, if any. */
  next: string | null;
  version: number;
  /** A newer version than one they accepted before: the wording changes. */
  updated: boolean;
}) {
  const id = useId();
  const { busy, run } = useAction();
  const { busy: signingOut, failed: signOutFailed, signOut } = useSignOut();
  const [ticked, setTicked] = useState(false);
  const [failed, setFailed] = useState(false);
  // True from a successful save until the next page replaces this one.
  const [done, setDone] = useState(false);
  const locked = busy || done;

  function submit() {
    if (!ticked || locked) return;
    setFailed(false);
    void run(
      () => acceptNotice(version, next),
      (result) => {
        setDone(true);
        window.location.assign(result.next);
      },
      () => setFailed(true),
    );
  }

  const status = locked
    ? "Saving your acceptance..."
    : failed
      ? "Error: acceptance not saved."
      : ticked
        ? `Ready. Accepting records version ${version} and the time.`
        : "Tick the box to continue.";

  return (
    <div className="pnform" aria-busy={locked || undefined}>
      {failed && (
        <div className="alert alert-danger pnerror" role="alert">
          <svg
            className="pnic"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01" />
          </svg>
          <div>
            <p>
              <strong>We could not save your acceptance.</strong>
            </p>
            <p>
              Nothing was recorded and you have not been signed out. Check your
              connection and try again.
            </p>
            <button className="btn btn-primary" type="button" onClick={submit}>
              Try again
            </button>
          </div>
        </div>
      )}
      <div className="pnconsent">
        <input
          id={`${id}-c`}
          type="checkbox"
          checked={ticked}
          disabled={locked}
          aria-describedby={`${id}-s`}
          onChange={(event) => setTicked(event.target.checked)}
        />
        <label htmlFor={`${id}-c`}>
          I have read the {updated ? "updated " : ""}privacy notice (version{" "}
          {version}) and I agree to it. <span className="pnreq">Required</span>
        </label>
      </div>
      <div className="pnfoot">
        <button
          className="btn btn-primary"
          type="button"
          onClick={submit}
          aria-disabled={!ticked || locked || undefined}
          aria-busy={locked || undefined}
        >
          {locked ? <Busy>Saving...</Busy> : "Accept and continue"}
        </button>
        {/* Posts to /sign-out through the empty form below: forms cannot nest. */}
        <button
          className="pnlink"
          type="submit"
          form={`${id}-out`}
          disabled={locked || signingOut}
        >
          {signingOut ? "Signing out..." : "Sign out"}
        </button>
      </div>
      <p className="pnstatus" id={`${id}-s`} role="status" aria-live="polite">
        {status}
      </p>
      {signOutFailed && <SignOutFailed />}
      <form id={`${id}-out`} method="post" action="/sign-out" onSubmit={signOut} />
    </div>
  );
}
