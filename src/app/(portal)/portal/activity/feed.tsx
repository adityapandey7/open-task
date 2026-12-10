"use client";

// The log, a page of 50 at a time (S39 mockup states 1 and 6 to 9). Later pages
// are appended below; the ones already shown stay if a page fails to load.
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  groupByDay,
  taskLabel,
  whoLabel,
  type PortalActivityEvent,
} from "@/lib/portal-activity";
import { useAction } from "@/app/(app)/people/use-action";
import type { PortalActivityPage } from "@/server/portal/serialise";
import { loadActivity } from "./actions";

function What({ event }: { event: PortalActivityEvent }) {
  const link = (
    <Link id={`ev-${event.id}`} href={`/portal/tasks/${event.key}`}>
      {taskLabel(event)}
    </Link>
  );
  const who = event.by && <strong>{whoLabel(event.by)}</strong>;
  switch (event.kind) {
    case "shared":
      return (
        <>
          {who} shared {link} with you
        </>
      );
    case "version":
      return (
        <>
          Version {event.version} of {link} was added
        </>
      );
    case "status":
      return (
        <>
          Status of {link} changed to {event.status}
        </>
      );
    case "approved":
      return (
        <>
          {who} approved version {event.version} of {link}
        </>
      );
    case "changes":
      return (
        <>
          {who} requested changes on version {event.version} of {link}
        </>
      );
    case "comment":
      return (
        <>
          {who} commented on {link}
        </>
      );
  }
}

export function ActivityFeed({
  screen,
  workspaceName,
  initial,
}: {
  screen: string;
  workspaceName: string;
  initial: PortalActivityPage;
}) {
  const [events, setEvents] = useState(initial.events);
  const [next, setNext] = useState(initial.next);
  const [pages, setPages] = useState(1);
  const [failed, setFailed] = useState(false);
  // The first row of the page that has just arrived: focus goes to it.
  const [arrived, setArrived] = useState<string | null>(null);
  const { busy, run } = useAction();

  useEffect(() => {
    if (arrived) document.getElementById(`ev-${arrived}`)?.focus();
  }, [arrived]);

  function more() {
    if (next === null) return;
    void run(
      () => loadActivity(screen, next),
      (result) => {
        // Access ended, or the log changed under the cursor: start afresh.
        if (result.status === "denied") return window.location.reload();
        const known = new Set(events.map((event) => event.id));
        const added = result.page.events.filter((event) => !known.has(event.id));
        setFailed(false);
        setEvents([...events, ...added]);
        setNext(result.page.next);
        setPages(pages + 1);
        setArrived(added[0]?.id ?? null);
      },
      () => setFailed(true),
    );
  }

  return (
    <>
      {groupByDay(events).map((group) => (
        <section
          className="day"
          key={group.day}
          aria-labelledby={`d-${group.day}`}
        >
          <h2 id={`d-${group.day}`}>
            <time dateTime={group.day}>{group.label}</time>{" "}
            {group.note && <span className="count">{group.note}</span>}
          </h2>
          <ul className="events">
            {group.events.map((event) => (
              <li key={event.id}>
                <time dateTime={event.at}>{event.time}</time>
                <p className="what">
                  <What event={event} />
                </p>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {(next !== null || pages > 1) && (
        <p className="skiphint sr">Events 1 to {events.length} shown</p>
      )}
      {next === null ? (
        <p className="endnote hint">
          That is everything since {workspaceName} first shared work with you.
        </p>
      ) : (
        <div className="more" role={busy ? "status" : undefined}>
          {failed && (
            <div className="alert alert-danger" role="alert">
              <strong>We could not load more events.</strong> The events above
              are still here. Try again.
              <div className="actions">
                <button
                  className="btn btn-secondary"
                  type="button"
                  aria-disabled={busy || undefined}
                  onClick={more}
                >
                  {busy ? (
                    <>
                      <span className="spinner dark" aria-hidden="true" />
                      Loading more events...
                    </>
                  ) : (
                    "Try again"
                  )}
                </button>
              </div>
            </div>
          )}
          <p className="hint">
            Showing the {events.length} most recent events
          </p>
          {!failed && (
            <button
              className="btn btn-secondary"
              type="button"
              aria-disabled={busy || undefined}
              onClick={more}
            >
              {busy ? (
                <>
                  <span className="spinner dark" aria-hidden="true" />
                  Loading more events...
                </>
              ) : (
                "Load more"
              )}
            </button>
          )}
        </div>
      )}
    </>
  );
}
