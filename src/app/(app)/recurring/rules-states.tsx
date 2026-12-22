"use client";

// The list's loading and failed states (E08 S66 mockup 14b and 14c).
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { AlertIcon } from "../_components/state-icons";

export function RulesLoading() {
  return (
    <div className="rc">
      <div className="phead">
        <div>
          <h1>Recurring</h1>
        </div>
      </div>
      <p role="status" className="rc-hint">
        Loading rules
      </p>
      <div className="rc-card" aria-hidden="true">
        <span className="rc-skel lg" />
        <span className="rc-skel lg" />
        <span className="rc-skel lg" />
        <span className="rc-skel lg" />
      </div>
    </div>
  );
}

/** The header stays; the list area says so and offers Try again. */
export function RulesFailed() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="rc">
      <div className="phead">
        <div>
          <h1>Recurring</h1>
          <p>Rules that create tasks on a schedule.</p>
        </div>
      </div>
      <div className="rc-alert error" role="alert">
        <AlertIcon />
        <div>
          <p>
            <strong>We couldn&apos;t load the rules.</strong> Your rules are safe and
            tasks keep being created.
          </p>
          <button
            className="btn btn-secondary btn-small"
            type="button"
            aria-busy={pending || undefined}
            onClick={() => start(() => router.refresh())}
          >
            Try again
          </button>
        </div>
      </div>
    </div>
  );
}
