"use client";

// One notification, in the bell panel and in the full list (E07 S58 mockup).
// The row is a link to the task that marks the notification read first; for a
// task the viewer can no longer see it is a button that shows nothing about it.
import { useRouter } from "next/navigation";
import type { MouseEvent, ReactNode } from "react";
import {
  isAlert,
  KIND_LABELS,
  LOCKED_TEXT,
  VERBS,
  type NoticeKind,
} from "@/lib/notification-view";
import type { NotificationItem } from "@/server/work/notifications";
import { open } from "./actions";
import { useUnread } from "./unread-context";

/** Where a person lands after opening a notification for a task they lost. */
export const NO_ACCESS_HREF = "/notifications?notice=no-access";

const ICONS: Record<NoticeKind | "lock", string> = {
  assigned: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M19 8v6M16 11h6",
  mentioned:
    "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.5 7.1",
  approved: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12.5l3 3 5-6",
  changes: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 8v5M12 16.5h.01",
  overdue: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 8v5M12 16.5h.01",
  escalated: "M5 21V4M5 4h11l-2 4 2 4H5",
  lock: "M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3",
};

function Icon({ kind }: { kind: NoticeKind | "lock" }) {
  const tone =
    kind === "lock"
      ? " lock"
      : kind === "changes" || kind === "overdue" || kind === "escalated"
        ? " warn"
        : "";
  return (
    <span className={`nico${tone}`}>
      <svg
        viewBox="0 0 24 24"
        width="18"
        height="18"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={ICONS[kind]} />
      </svg>
    </span>
  );
}

/** Opens a notification: marks it read, re-checks access, then goes there. */
export function useOpenNotification(screen: string, onOpened?: () => void) {
  const router = useRouter();
  const { refresh } = useUnread();
  return async (item: NotificationItem, event?: MouseEvent) => {
    // New tab, new window and the like are the browser's own business.
    if (
      event &&
      (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    ) {
      return;
    }
    event?.preventDefault();
    let answer: Awaited<ReturnType<typeof open>> | null = null;
    try {
      answer = await open(screen, item.id);
    } catch {
      answer = null;
    }
    onOpened?.();
    void refresh();
    if (answer?.status === "task") router.push(`/tasks/${answer.key}`);
    else if (answer?.status === "no-access") router.push(NO_ACCESS_HREF);
    // Could not ask: a row with a task still goes there; the task page checks.
    else if (item.detail) router.push(`/tasks/${item.detail.key}`);
  };
}

export function NoticeRow({
  item,
  variant,
  screen,
  onOpened,
  side,
}: {
  item: NotificationItem;
  variant: "panel" | "page";
  screen: string;
  onOpened?: () => void;
  /** The page's Unread pill and Mark as read; the panel's dot comes from here. */
  side?: ReactNode;
}) {
  const openIt = useOpenNotification(screen, onOpened);
  const when = variant === "panel" ? item.inPanel : item.inList;
  const { detail } = item;
  const sideContent = side ?? (
    <span className="nside">
      {item.unread && <span className="ndot" aria-hidden="true" />}
    </span>
  );
  return (
    <li className={item.unread ? "nitem unread" : "nitem"}>
      {detail ? (
        <a
          className="nopen"
          href={`/tasks/${detail.key}`}
          onClick={(event) => void openIt(item, event)}
        >
          <Icon kind={detail.kind} />
          <span className="nbody">
            <span className="ntext">
              {item.unread && <span className="sr">Unread. </span>}
              <span className="sr">{KIND_LABELS[detail.kind]} </span>
              {detail.who === null || isAlert(detail.kind) ? (
                <>
                  <span className="nkey">{detail.key}</span> {detail.title}{" "}
                  {detail.tail}
                </>
              ) : (
                <>
                  <strong>{detail.who}</strong> {VERBS[detail.kind]}{" "}
                  <span className="nkey">{detail.key}</span> {detail.title}
                </>
              )}
            </span>
            {detail.quote && (
              <span className="nquote">&ldquo;{detail.quote}&rdquo;</span>
            )}
            <span className="nmeta">
              {[
                detail.client,
                detail.wasDue ? `was due ${detail.wasDue}` : null,
                when,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
        </a>
      ) : (
        <button
          className="nopen nobtn"
          type="button"
          onClick={() => void openIt(item)}
        >
          <Icon kind="lock" />
          <span className="nbody">
            <span className="ntext">
              {item.unread && <span className="sr">Unread. </span>}
              <span className="sr">Notification. </span>
              {LOCKED_TEXT}
            </span>
            <span className="nmeta">{when}</span>
          </span>
        </button>
      )}
      {sideContent}
    </li>
  );
}
