"use client";

// No switch at all: a guessed state could lead to a wrong change (S67 mockup 15).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { AlertIcon } from "../../_components/state-icons";

export default function ModeError() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="wm">
      <p className="crumb">
        <Link href="/settings">Settings</Link> / Workspace mode
      </p>
      <div className="phead">
        <div>
          <h1>Workspace mode</h1>
        </div>
      </div>
      <div className="alert alert-danger wm-ic" role="alert">
        <AlertIcon />
        <strong>We could not load the workspace mode.</strong> Nothing was
        changed. Check your connection and try again.
        <div className="wm-acts">
          <button
            className="btn btn-secondary btn-small"
            type="button"
            aria-busy={pending || undefined}
            onClick={() => start(() => router.refresh())}
          >
            Try again
          </button>
          <Link className="btn btn-secondary btn-small" href="/settings">
            Back to Settings
          </Link>
        </div>
      </div>
    </div>
  );
}
