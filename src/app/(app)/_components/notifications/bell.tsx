"use client";

// The bell in the shell's header and the panel under it (E07 S58 mockup): the
// latest few notifications, Mark all as read, and the way to the full list and
// the settings. Not modal: Escape, a click elsewhere or Tab out closes it.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { badgeText, bellName, panelSub } from "@/lib/notification-view";
import type { NotificationItem } from "@/server/work/notifications";
import { loadPanel, markAllRead } from "./actions";
import { NoticeRow } from "./notice-row";
import { useUnread } from "./unread-context";

type Panel =
  | { phase: "loading" }
  | { phase: "failed" }
  | {
      phase: "ready";
      unread: number;
      total: number;
      items: NotificationItem[];
      /** Marking all failed: nothing changed. */
      markFailed: boolean;
      /** Read out after Mark all as read. */
      said: string;
    };

const SETTINGS_HREF = "/profile#notifications";

export function NotificationBell({ identity }: { identity: string }) {
  const { unread, setUnread, refresh } = useUnread();
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<Panel>({ phase: "loading" });
  const [marking, setMarking] = useState(false);
  const bell = useRef<HTMLButtonElement>(null);
  const region = useRef<HTMLDivElement>(null);
  const markAll = useRef<HTMLButtonElement>(null);
  // Only the newest load counts, and none once the panel is closed.
  const loadId = useRef(0);
  const needsFocus = useRef(false);

  async function load() {
    const mine = ++loadId.current;
    setPanel({ phase: "loading" });
    let next: Panel = { phase: "failed" };
    try {
      const answer = await loadPanel(identity);
      if (answer.status === "ok") {
        next = {
          phase: "ready",
          unread: answer.unread,
          total: answer.total,
          items: answer.items,
          markFailed: false,
          said: "",
        };
        setUnread(answer.unread);
      }
    } catch {
      // Shown as failed below.
    }
    if (mine === loadId.current) setPanel(next);
  }

  function show() {
    needsFocus.current = true;
    setOpen(true);
    void load();
  }

  function close(returnFocus: boolean) {
    loadId.current++;
    // The effect of a load that has just ended may still be to come: it must not
    // take the focus back into a panel that is going (S125).
    needsFocus.current = false;
    setOpen(false);
    if (returnFocus) bell.current?.focus();
  }

  // Opening moves focus to the first control: Mark all as read once the panel
  // has loaded, the panel itself while it loads.
  useEffect(() => {
    if (!open || !needsFocus.current) return;
    if (panel.phase === "ready") {
      needsFocus.current = false;
      (markAll.current ?? region.current)?.focus();
    } else if (panel.phase === "loading") {
      region.current?.focus();
    } else {
      needsFocus.current = false;
    }
  }, [open, panel.phase]);

  // A click anywhere else closes it.
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!region.current?.contains(target) && !bell.current?.contains(target)) {
        close(false);
      }
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  async function readAll() {
    if (panel.phase !== "ready" || panel.unread === 0 || marking) return;
    setMarking(true);
    let ok = false;
    try {
      ok = (await markAllRead(identity)).status === "ok";
    } catch {
      ok = false;
    }
    setMarking(false);
    setPanel((now) =>
      now.phase !== "ready"
        ? now
        : ok
          ? {
              ...now,
              unread: 0,
              markFailed: false,
              said: "All notifications marked as read.",
              items: now.items.map((item) => ({ ...item, unread: false })),
            }
          : { ...now, markFailed: true, said: "" },
    );
    if (ok) setUnread(0);
    else void refresh();
  }

  const badge = badgeText(unread);
  return (
    <>
      <button
        ref={bell}
        className="bell"
        type="button"
        aria-label={bellName(unread)}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls="npanel"
        onClick={() => (open ? close(false) : show())}
      >
        <svg
          viewBox="0 0 24 24"
          width="22"
          height="22"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 7H4c0-1 2-2 2-7zM10 20a2 2 0 0 0 4 0" />
        </svg>
        {badge && (
          <span className="bellcount" aria-hidden="true">
            {badge}
          </span>
        )}
      </button>
      {open && (
        <div
          ref={region}
          id="npanel"
          className="npanel"
          role="region"
          aria-label="Notifications"
          aria-busy={panel.phase === "loading" || undefined}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              close(true);
            }
          }}
          onBlur={(event) => {
            // Tab out of the panel (not onto the bell, which toggles it).
            const to = event.relatedTarget as Node | null;
            if (to && !event.currentTarget.contains(to) && !bell.current?.contains(to)) {
              close(false);
            }
          }}
        >
          <PanelBody
            panel={panel}
            identity={identity}
            marking={marking}
            markAll={markAll}
            onMarkAll={() => void readAll()}
            onRetry={() => void load()}
            onClose={() => close(false)}
          />
        </div>
      )}
    </>
  );
}

function PanelBody({
  panel,
  identity,
  marking,
  markAll,
  onMarkAll,
  onRetry,
  onClose,
}: {
  panel: Panel;
  identity: string;
  marking: boolean;
  markAll: React.RefObject<HTMLButtonElement | null>;
  onMarkAll: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  if (panel.phase === "loading") {
    return (
      <>
        <div className="nphead">
          <h2>
            Notifications<span className="sub">Loading...</span>
          </h2>
        </div>
        <p className="npmsg" role="status" style={{ paddingBottom: 0 }}>
          Loading your notifications...
        </p>
        <div>
          {[0, 1, 2].map((n) => (
            <div className="nskel" aria-hidden="true" key={n}>
              <span className="c" />
              <span>
                <span className="skel" style={{ width: "85%" }} />
                <span className="skel" style={{ width: "60%" }} />
                <span className="skel" style={{ width: "35%" }} />
              </span>
            </div>
          ))}
        </div>
      </>
    );
  }
  const footer = (
    <div className="npfoot">
      <Link href="/notifications" onClick={onClose}>
        See all notifications
      </Link>
      <Link href={SETTINGS_HREF} onClick={onClose}>
        Notification settings
      </Link>
    </div>
  );
  if (panel.phase === "failed") {
    return (
      <>
        <div className="nphead">
          <h2>Notifications</h2>
        </div>
        <div className="alert alert-danger" role="alert">
          <strong>We could not load your notifications.</strong> Please try again.
          <div className="actions">
            <button className="btn btn-secondary" type="button" onClick={onRetry}>
              Try again
            </button>
          </div>
        </div>
        {footer}
      </>
    );
  }
  const none = panel.total === 0;
  return (
    <>
      <div className="nphead">
        <h2>
          Notifications
          <span className="sub">{panelSub(panel.unread, panel.total)}</span>
        </h2>
        {!none && (
          <button
            ref={markAll}
            className="btn btn-secondary btn-small"
            type="button"
            aria-disabled={panel.unread === 0 || marking || undefined}
            onClick={onMarkAll}
          >
            {marking ? "Marking..." : "Mark all as read"}
          </button>
        )}
      </div>
      <p className="sr" role="status">
        {panel.said}
      </p>
      {panel.markFailed && (
        <div className="alert alert-danger" role="alert">
          <strong>We could not mark that as read.</strong> Nothing was changed.
          Please try again.
        </div>
      )}
      {none ? (
        <p className="npmsg">
          <strong>No notifications yet</strong>
          You will see a notice here when someone assigns you a task, mentions you
          in a comment, or a client decides an approval on your task.
        </p>
      ) : (
        <ul className="nlist">
          {panel.items.map((item) => (
            <NoticeRow
              key={item.id}
              item={item}
              variant="panel"
              screen={identity}
              onOpened={onClose}
            />
          ))}
        </ul>
      )}
      {footer}
    </>
  );
}
