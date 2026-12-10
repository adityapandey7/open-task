"use client";

// The "Reminder" block of the Client approval panel (S46 mockup): when the one
// reminder is planned, what was sent to whom with a text status for each
// delivery, or why none was sent. Loaded on its own, so that a failure here
// never hides the panel or Withdraw request. Read only: failed deliveries are
// retried by the system, so there is no button for it. No phone numbers.
import { unstable_rethrow } from "next/navigation";
import { useEffect, useId, useState } from "react";
import type {
  ReminderLine,
  ReminderView,
} from "@/server/work/approval-reminder";
import { loadReminder } from "./actions";

type State =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "none" }
  | { kind: "ready"; view: ReminderView };

async function fetchReminder(screen: string, taskKey: string): Promise<State> {
  try {
    const result = await loadReminder(screen, taskKey);
    if (result.status === "ok") return { kind: "ready", view: result.view };
    return result.status === "none" ? { kind: "none" } : { kind: "failed" };
  } catch (error) {
    unstable_rethrow(error);
    return { kind: "failed" };
  }
}

function Line({ line }: { line: ReminderLine }) {
  return (
    <p className={line.muted ? "muted" : undefined}>
      {line.words.map((word, index) =>
        typeof word === "string" ? (
          word
        ) : (
          <strong key={index}>{word.strong}</strong>
        ),
      )}
    </p>
  );
}

export function ReminderBlock({
  screen,
  taskKey,
  version,
}: {
  screen: string;
  taskKey: string;
  /** Changes when the request does, so that the block is read again. */
  version: string;
}) {
  const heading = useId();
  const [state, setState] = useState<State>({ kind: "loading" });
  // Bumped to read the block again.
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    void fetchReminder(screen, taskKey).then((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
    };
  }, [screen, taskKey, version, tick]);

  if (state.kind === "none") return null;
  return (
    <div className="rem" role="group" aria-labelledby={heading}>
      <h3 id={heading}>Reminder</h3>
      {state.kind === "loading" && (
        <div aria-busy="true">
          <p className="muted" role="status">
            Loading reminder details...
          </p>
          <div aria-hidden="true">
            {["70%", "90%", "55%"].map((width) => (
              <span className="skel" key={width} style={{ width }} />
            ))}
          </div>
        </div>
      )}
      {state.kind === "failed" && (
        <div className="alert alert-danger" role="alert">
          <strong>We could not load the reminder details.</strong> The request
          itself is unaffected.
          <div className="actions">
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={() => {
                setState({ kind: "loading" });
                setTick((now) => now + 1);
              }}
            >
              Try again
            </button>
          </div>
        </div>
      )}
      {state.kind === "ready" && (
        <>
          {state.view.lead.map((line, index) => (
            <Line key={index} line={line} />
          ))}
          {state.view.groups.length > 0 && (
            <ul className="rl">
              {state.view.groups.flatMap((group) => [
                <li key={group.title} className="grp-row">
                  <span className="grp">{group.title}</span>
                </li>,
                ...group.rows.map((row) => (
                  <li key={row.id}>
                    <span className="to">
                      {row.name}
                      <small>{row.detail}</small>
                    </span>
                    <span className={`rpill ${row.tone}`}>{row.label}</span>
                  </li>
                )),
              ])}
            </ul>
          )}
          {state.view.foot.map((line, index) => (
            <Line key={index} line={line} />
          ))}
        </>
      )}
    </div>
  );
}
