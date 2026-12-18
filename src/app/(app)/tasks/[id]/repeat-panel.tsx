// The Repeat panel of a one-time task (E08 S66 mockup 17): Admin and the client's
// Manager get "Set up repeat", which opens the rule form filled in from this task
// (the task itself stays one-time). Anyone else sees the button locked with the
// reason and who to ask. A task a rule made has no panel; its marker says so.
import Link from "next/link";
import type { RepeatPanel as Panel } from "@/server/work/rule-pages";

export function RepeatPanel({ panel }: { panel: Panel }) {
  if (panel.state !== "none") return null;
  return (
    <section className="panel rc-panel" aria-labelledby="rc-panel-h">
      <h2 id="rc-panel-h">Repeat</h2>
      <p>
        <span className="rc-badge">One-time</span>{" "}
        <span className="muted">This task does not repeat.</span>
      </p>
      {!panel.hasClient ? (
        <p className="muted" id="rc-panel-why">
          A repeating task needs a client. Add a client to this task first.
        </p>
      ) : panel.canSet ? (
        <>
          <Link className="btn btn-secondary" href={panel.href}>
            Set up repeat
          </Link>
          <p className="muted">
            Opens a new rule filled in from this task. This task stays as it is.
          </p>
        </>
      ) : (
        <>
          <button
            className="btn btn-secondary"
            type="button"
            aria-disabled="true"
            aria-describedby="rc-panel-why"
          >
            Set up repeat
          </button>
          <p className="muted" id="rc-panel-why">
            Only an Admin or the client&apos;s Manager can set up a repeat.
            {panel.ask && ` Ask ${panel.ask}.`}
          </p>
        </>
      )}
    </section>
  );
}
