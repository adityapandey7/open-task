"use client";

// The /notifications page's body (E07 S58 mockup): Mark all as read, the status
// lines, the rows with a Mark as read button on each unread one, and the pager.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { pagerText, pageSummary } from "@/lib/notification-view";
import type { NotificationItem } from "@/server/work/notifications";
import { markAllRead, markRead } from "./actions";
import { NoticeRow } from "./notice-row";
import { useUnread } from "./unread-context";

const SETTINGS_HREF = "/profile#notifications";

export interface ListData {
  page: number;
  pages: number;
  total: number;
  unread: number;
  items: NotificationItem[];
}

type Said =
  | { kind: "one"; label: string }
  | { kind: "all" }
  | { kind: "failed" }
  | null;

export function NotificationHead({
  busy,
  disabled,
  onMarkAll,
}: {
  busy: boolean;
  disabled: boolean;
  /** Left out while the page loads or failed: the button is then disabled. */
  onMarkAll?: () => void;
}) {
  return (
    <div className="phead">
      <div>
        <h1>Notifications</h1>
        <p className="lead">
          Assignments, mentions and approval decisions on your work.{" "}
          <Link href={SETTINGS_HREF}>Notification settings</Link>
        </p>
      </div>
      <button
        className="btn btn-secondary"
        type="button"
        disabled={busy || undefined}
        aria-disabled={busy || disabled || undefined}
        aria-busy={busy || undefined}
        onClick={onMarkAll}
      >
        {busy ? (
          <>
            <span
              className="spinner"
              style={{
                borderColor: "rgba(28,40,38,.3)",
                borderTopColor: "var(--color-text)",
              }}
              aria-hidden="true"
            />
            Marking...
          </>
        ) : (
          "Mark all as read"
        )}
      </button>
    </div>
  );
}

export function NotificationList({
  screen,
  data,
  noAccess,
}: {
  screen: string;
  data: ListData;
  /** The person was sent here from a notification of a task they lost. */
  noAccess: boolean;
}) {
  const router = useRouter();
  const { refresh, setUnread } = useUnread();
  // What the server sent; local changes show at once and the next send replaces them.
  const [local, setLocal] = useState({ source: data, view: data });
  if (local.source !== data) setLocal({ source: data, view: data });
  const view = local.view;

  const [saving, setSaving] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);
  const [said, setSaid] = useState<Said>(null);
  const list = useRef<HTMLUListElement>(null);
  const lost = useRef<HTMLDivElement>(null);
  // The row whose Mark as read just went: focus moves to the next row's link.
  const focusRow = useRef<number | null>(null);

  // A notice that says something is wrong is where the eyes and the keyboard go.
  useEffect(() => {
    if (noAccess) lost.current?.focus();
  }, [noAccess]);

  useEffect(() => {
    if (focusRow.current === null) return;
    const rows = list.current?.querySelectorAll<HTMLElement>(".nitem") ?? [];
    const target = rows[focusRow.current + 1] ?? rows[focusRow.current];
    target?.querySelector<HTMLElement>(".nopen")?.focus();
    focusRow.current = null;
  }, [view]);

  const change = (items: NotificationItem[], unread: number) =>
    setLocal((now) => ({ ...now, view: { ...now.view, items, unread } }));

  async function readOne(item: NotificationItem, index: number) {
    if (saving || savingAll) return;
    setSaving(item.id);
    setSaid(null);
    let ok = false;
    try {
      ok = (await markRead(screen, item.id)).status === "ok";
    } catch {
      ok = false;
    }
    setSaving(null);
    if (!ok) {
      setSaid({ kind: "failed" });
      return;
    }
    focusRow.current = index;
    change(
      view.items.map((one) => (one.id === item.id ? { ...one, unread: false } : one)),
      Math.max(0, view.unread - 1),
    );
    setSaid({
      kind: "one",
      label: item.detail ? item.detail.key || item.detail.title : "This notification",
    });
    void refresh();
    router.refresh();
  }

  async function readAll() {
    if (savingAll || saving || view.unread === 0) return;
    setSavingAll(true);
    setSaid(null);
    let ok = false;
    try {
      ok = (await markAllRead(screen)).status === "ok";
    } catch {
      ok = false;
    }
    setSavingAll(false);
    if (!ok) {
      setSaid({ kind: "failed" });
      return;
    }
    change(view.items.map((one) => ({ ...one, unread: false })), 0);
    setUnread(0);
    setSaid({ kind: "all" });
    router.refresh();
  }

  const summary = pageSummary(view.unread, view.total, view.page);
  const empty = view.total === 0;
  const turn = (label: string, to: number, enabled: boolean) =>
    enabled ? (
      <Link
        className="btn btn-secondary btn-small"
        href={to === 1 ? "/notifications" : `/notifications?page=${to}`}
      >
        {label}
      </Link>
    ) : (
      <button className="btn btn-secondary btn-small" type="button" aria-disabled="true">
        {label}
      </button>
    );

  return (
    <div className="npage">
      <NotificationHead
        busy={savingAll}
        disabled={view.unread === 0}
        onMarkAll={() => void readAll()}
      />
      {noAccess && (
        <div className="alert alert-warning" role="alert" tabIndex={-1} ref={lost}>
          <strong>You no longer have access to this task.</strong> Nothing about
          it is shown here. If you need it back, ask an Admin or Manager.
        </div>
      )}
      {said?.kind === "one" && (
        <div className="alert alert-info" role="status">
          <strong>Marked as read.</strong> {said.label} is no longer counted as
          unread.
        </div>
      )}
      {said?.kind === "all" && (
        <div className="alert alert-info" role="status">
          <strong>All notifications marked as read.</strong>
        </div>
      )}
      {said?.kind === "failed" && (
        <div className="alert alert-danger" role="alert">
          <strong>We could not mark that as read.</strong> Nothing was changed.
          Please try again.
        </div>
      )}
      {empty ? (
        <div className="empty">
          <h2>No notifications yet</h2>
          <p>
            You will see a notice here when someone assigns you a task, mentions
            you in a comment, or a client decides an approval on your task.
          </p>
          <p style={{ marginTop: 12 }}>
            <Link href={SETTINGS_HREF}>Notification settings</Link>
          </p>
        </div>
      ) : (
        <>
          <div className="nbar">
            <p className="nsum" style={{ margin: 0 }} role="status">
              <strong>{summary.strong}</strong>
              {summary.rest}
            </p>
          </div>
          <div className="nwrap">
            <ul
              ref={list}
              className={savingAll ? "nlist busy" : "nlist"}
              aria-busy={savingAll || undefined}
              aria-label="Notifications"
            >
              {view.items.map((item, index) => (
                <NoticeRow
                  key={item.id}
                  item={item}
                  variant="page"
                  screen={screen}
                  side={
                    <span className="nside">
                      {item.unread && (
                        <>
                          <span className="pill active">Unread</span>
                          <button
                            className="btn btn-secondary btn-small"
                            type="button"
                            aria-label={`Mark as read: ${
                              item.detail
                                ? `${item.detail.key} ${item.detail.title}`.trim()
                                : `notification from ${item.inList}`
                            }`}
                            aria-busy={saving === item.id || undefined}
                            onClick={() => void readOne(item, index)}
                          >
                            Mark as read
                          </button>
                        </>
                      )}
                    </span>
                  }
                />
              ))}
            </ul>
          </div>
          <nav className="pager" aria-label="Pages">
            <span>
              {pagerText(view.page, view.pages, view.total, view.items.length)}
            </span>
            <div>
              {turn("Previous", view.page - 1, view.page > 1)}
              {turn("Next", view.page + 1, view.page < view.pages)}
            </div>
          </nav>
        </>
      )}
    </div>
  );
}
