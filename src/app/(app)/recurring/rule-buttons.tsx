"use client";

// Edit rule, Stop rule and the stop confirmation (E08 S66 mockups 9, 11, 12, 15).
// Someone without the right sees the buttons as locked, with the reason and
// the names to ask beside them; the server refuses them anyway.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { stopRuleAction } from "./actions";

const Lock = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);

type Stop =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "failed" }
  | { kind: "denied" }
  | { kind: "stopped" };

export function RuleButtons({
  screen,
  ruleId,
  title,
  canManage,
  stopped,
  taskCount,
  from,
}: {
  screen: string;
  ruleId: string;
  title: string;
  canManage: boolean;
  stopped: boolean;
  taskCount: number;
  /** "Mon 21 Dec 2026": the day no more tasks are made from. */
  from: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [stop, setStop] = useState<Stop>({ kind: "idle" });
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      element.showModal();
      // The safe choice starts focused.
      cancel.current?.focus();
    }
    if (!open && element.open) element.close();
  }, [open]);

  if (stopped) {
    return canManage ? (
      <div className="rc-pact">
        <Link className="btn btn-secondary" href={`/recurring/new?similar=${ruleId}`}>
          Create a similar rule
        </Link>
      </div>
    ) : null;
  }

  if (!canManage) {
    return (
      <div className="rc-pact">
        <button className="btn btn-secondary" type="button" aria-disabled="true" aria-describedby="rc-why">
          <Lock />
          Edit rule
        </button>
        <button className="btn btn-secondary" type="button" aria-disabled="true" aria-describedby="rc-why">
          <Lock />
          Stop rule
        </button>
      </div>
    );
  }

  async function confirm() {
    if (stop.kind === "saving") return;
    setStop({ kind: "saving" });
    let result: Awaited<ReturnType<typeof stopRuleAction>>;
    try {
      result = await stopRuleAction(screen, ruleId);
    } catch {
      setStop({ kind: "failed" });
      return;
    }
    if (result.status === "ok" || result.status === "stopped") {
      setStop({ kind: "stopped" });
      setOpen(false);
      router.push(`/recurring/${ruleId}?saved=stopped`);
      router.refresh();
      return;
    }
    setStop({ kind: result.status === "denied" ? "denied" : "failed" });
  }

  return (
    <div className="rc-pact">
      <Link className="btn btn-secondary" href={`/recurring/${ruleId}/edit`}>
        Edit rule
      </Link>
      <button
        className="btn btn-secondary rc-stop"
        type="button"
        onClick={() => {
          setStop({ kind: "idle" });
          setOpen(true);
        }}
      >
        Stop rule
      </button>
      <dialog
        ref={dialog}
        className="dialog rc-dialog"
        role="alertdialog"
        aria-labelledby="rc-stop-t"
        aria-describedby="rc-stop-d"
        onClose={() => setOpen(false)}
      >
        <h2 id="rc-stop-t">Stop &quot;{title}&quot;?</h2>
        <div id="rc-stop-d">
          <p>
            <strong>No more tasks will be created.</strong>
            {from ? ` The next one, on ${from}, will not be made.` : ""}
          </p>
          <ul>
            <li>
              {taskCount === 1
                ? "The 1 task already created stays as it is, open or done."
                : `The ${taskCount} tasks already created stay as they are, open or done.`}
            </li>
            <li>
              You can&apos;t restart this rule. To repeat the work again, create a new rule.
            </li>
          </ul>
        </div>
        {stop.kind === "failed" && (
          <p className="rc-err" role="alert">
            We couldn&apos;t stop the rule. Nothing was changed. Try again.
          </p>
        )}
        {stop.kind === "denied" && (
          <p className="rc-err" role="alert">
            You can&apos;t stop this rule. Only an Admin or the client&apos;s Manager can.
            Nothing was changed.
          </p>
        )}
        <div className="rc-dfoot">
          <button
            className="btn btn-secondary"
            type="button"
            ref={cancel}
            disabled={stop.kind === "saving"}
            onClick={() => setOpen(false)}
          >
            Cancel
          </button>
          <button
            className="btn btn-danger"
            type="button"
            aria-busy={stop.kind === "saving" || undefined}
            onClick={() => void confirm()}
          >
            {stop.kind === "saving" ? "Stopping" : "Stop rule"}
          </button>
        </div>
      </dialog>
    </div>
  );
}
