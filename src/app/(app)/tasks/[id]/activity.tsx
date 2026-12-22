"use client";

// The panel under the description: Comments, and for those who may see it, a
// History tab beside them (S20). The address records the chosen tab.
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { HistoryPage } from "@/server/work/history";
import { EmailMark, WhatsAppMark } from "../email-mark";
import { TaskIcon } from "../task-icon";
import { loadHistory } from "./actions";
import { ReplyPanel } from "./email-reply-panel";

/** The event a panel sends when it has written history (E08 S69). */
export const HISTORY_CHANGED = "task:history-changed";

/** The event "View reply" outside History sends to open the message there (E10 S132). */
const OPEN_MESSAGE = "task:open-message";
interface Asked {
  messageId: string;
  /** Gets the focus back when the message is closed. */
  from: HTMLButtonElement;
}
export const openMessage = (asked: Asked) =>
  window.dispatchEvent(new CustomEvent<Asked>(OPEN_MESSAGE, { detail: asked }));

const TABS = ["Comments", "History"] as const;
type Tab = (typeof TABS)[number];

/** The address says which tab is open. */
function record(tab: Tab) {
  const search = tab === "History" ? "?tab=history" : "";
  window.history.replaceState(null, "", window.location.pathname + search);
}

export function Activity({
  screen,
  taskKey,
  history,
  startAt,
  revision,
  children,
}: {
  screen: string;
  taskKey: string;
  /** Whether this viewer may see the history. */
  history: boolean;
  startAt: Tab;
  /** Changes when the task does, so that the history is read again. */
  revision: string;
  /** The comments. Kept while History is shown, with anything half written. */
  children: ReactNode;
}) {
  const [chosen, setChosen] = useState<Tab>(startAt);
  const id = useId();
  // A panel that writes history without refreshing the page (the custom
  // fields, E08 S69) says so, and the history is read again.
  const [bump, setBump] = useState(0);
  useEffect(() => {
    const changed = () => setBump((n) => n + 1);
    window.addEventListener(HISTORY_CHANGED, changed);
    return () => window.removeEventListener(HISTORY_CHANGED, changed);
  }, []);
  const [asked, setAsked] = useState<Asked | null>(null);
  useEffect(() => {
    if (!history) return;
    const open = (event: Event) => {
      setAsked((event as CustomEvent<Asked>).detail);
      setBump((n) => n + 1);
      setChosen("History");
      record("History");
    };
    window.addEventListener(OPEN_MESSAGE, open);
    return () => window.removeEventListener(OPEN_MESSAGE, open);
  }, [history]);
  if (!history) {
    return (
      <section className="panel" aria-label="Comments">
        {children}
      </section>
    );
  }

  function choose(tab: Tab) {
    setChosen(tab);
    setAsked(null);
    record(tab);
    document.getElementById(`${id}-${tab}`)?.focus();
  }

  return (
    <section className="panel" aria-label={chosen}>
      <div className="tabs" role="tablist" aria-label="Task activity">
        {TABS.map((tab) => (
          <button
            key={tab}
            id={`${id}-${tab}`}
            className="tab"
            type="button"
            role="tab"
            aria-selected={chosen === tab}
            aria-controls={`${id}-${tab}-panel`}
            tabIndex={chosen === tab ? 0 : -1}
            onClick={() => choose(tab)}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                choose(tab === "Comments" ? "History" : "Comments");
              }
            }}
          >
            {tab}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`${id}-Comments-panel`}
        aria-labelledby={`${id}-Comments`}
        hidden={chosen !== "Comments"}
      >
        {children}
      </div>
      <div
        role="tabpanel"
        id={`${id}-History-panel`}
        aria-labelledby={`${id}-History`}
        hidden={chosen !== "History"}
      >
        {chosen === "History" && (
          <History
            key={`${revision}/${bump}`}
            screen={screen}
            taskKey={taskKey}
            asked={asked}
            forget={() => setAsked(null)}
          />
        )}
      </div>
    </section>
  );
}

/** An unclear reply's text under its entry, cut with "Show more" (E10 S85). */
function Quote({ quote }: { quote: { text: string; full: string | null } }) {
  const [more, setMore] = useState(false);
  return (
    <p className="hquote">
      {more && quote.full ? quote.full : quote.text}
      {quote.full !== null && (
        <>
          {!more && "\u2026 "}
          <button
            className="btn btn-link btn-small"
            type="button"
            aria-expanded={more}
            onClick={() => setMore(!more)}
          >
            {more ? "Show less" : "Show more"}
          </button>
        </>
      )}
    </p>
  );
}

function History({
  screen,
  taskKey,
  asked,
  forget,
}: {
  screen: string;
  taskKey: string;
  /** A message to open with the list. */
  asked: Asked | null;
  /** It was closed: do not open it again when the list is read again. */
  forget: () => void;
}) {
  const [page, setPage] = useState<HistoryPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  // The reply that is open under the list, and the button that opened it.
  const [reply, setReply] = useState<string | null>(asked?.messageId ?? null);
  const opener = useRef<HTMLButtonElement | null>(asked?.from ?? null);

  // State is set only once the answer is here.
  const load = useCallback(
    (beforeId?: string) =>
      loadHistory(screen, taskKey, beforeId).then(
        (result) => {
          // Out of date, or access ended: the reloaded page says what is left.
          if (result.status === "stale" || result.status === "denied") {
            return window.location.reload();
          }
          if (result.status === "failed") setFailed(true);
          else {
            setPage((shown) =>
              beforeId && shown
                ? {
                    more: result.page.more,
                    entries: [...shown.entries, ...result.page.entries],
                  }
                : result.page,
            );
          }
          setLoading(false);
        },
        () => {
          setFailed(true);
          setLoading(false);
        },
      ),
    [screen, taskKey],
  );

  function again(beforeId?: string) {
    setFailed(false);
    setLoading(true);
    void load(beforeId);
  }

  // Once, when the tab is opened.
  useEffect(() => {
    void load();
  }, [load]);

  const last = page?.entries.at(-1)?.id;
  return (
    <>
      {!page && loading && (
        <>
          <div aria-hidden="true">
            {["85%", "45%", "70%", "46%", "80%"].map((width) => (
              <span className="skel" key={width} style={{ width }} />
            ))}
          </div>
          <p className="muted" role="status">
            Loading history...
          </p>
        </>
      )}
      {page && page.entries.length === 0 && (
        <p className="muted">No history recorded for this task.</p>
      )}
      {page && page.entries.length > 0 && (
        <ol className="history">
          {page.entries.map((entry) => (
            <li
              key={entry.id}
              className={
                entry.automatic
                  ? entry.failed
                    ? "sys fail"
                    : "sys"
                  : entry.email?.warn
                    ? "viamail warn"
                    : entry.email
                      ? "viamail"
                      : undefined
              }
            >
              <span className={entry.tone ? `dot ${entry.tone}` : "dot"}>
                <TaskIcon name={entry.icon} size={16} />
              </span>
              <div>
                <span className="what">
                  {entry.automatic && <span className="autotag">Automatic</span>}
                  {!entry.standalone && (
                    <>
                      <strong>
                        {entry.actor}
                        {entry.actorDeactivated && (
                          <span className="flag"> (deactivated)</span>
                        )}
                      </strong>{" "}
                    </>
                  )}
                  {entry.what.map((word, index) =>
                    typeof word === "string" ? (
                      word
                    ) : word.old ? (
                      <s className="old" key={index}>
                        {word.strong}
                      </s>
                    ) : (
                      <strong key={index}>{word.strong}</strong>
                    ),
                  )}
                  {entry.chip && (
                    <>
                      {" "}
                      <span className="badge plain">{entry.chip}</span>
                    </>
                  )}
                </span>
                <span className="when">
                  {entry.at} &middot;{" "}
                  {entry.source === "WhatsApp" || entry.email?.channel === "WHATSAPP" ? (
                    <WhatsAppMark />
                  ) : entry.source === "Email" || entry.email ? (
                    <EmailMark />
                  ) : (
                    <>via {entry.source}</>
                  )}
                  {entry.email?.note && <> &middot; {entry.email.note}</>}
                  {entry.email?.reply === "view" && (
                    <>
                      {" "}
                      &middot;{" "}
                      <button
                        className="btn btn-link btn-small"
                        type="button"
                        aria-expanded={reply === entry.email.messageId}
                        onClick={(event) => {
                          opener.current = event.currentTarget;
                          setReply(
                            reply === entry.email!.messageId ? null : entry.email!.messageId,
                          );
                        }}
                      >
                        {entry.email.channel === "WHATSAPP" ? "View message" : "View reply"}
                      </button>
                    </>
                  )}
                  {entry.email?.reply === "removed" && (
                    <>
                      {" "}
                      &middot;{" "}
                      <span className="muted">
                        {entry.email.channel === "WHATSAPP"
                          ? "Original message removed after 30 days"
                          : "Original reply removed after 30 days"}
                      </span>
                    </>
                  )}
                </span>
                {entry.email?.quote && <Quote quote={entry.email.quote} />}
                {entry.change && (
                  <details>
                    <summary>Show change</summary>
                    <dl>
                      <dt>Before</dt>
                      <dd>{entry.change.before}</dd>
                      <dt>After</dt>
                      <dd>{entry.change.after}</dd>
                    </dl>
                  </details>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
      {/* After the list, so that the list does not push an open message away. */}
      {reply !== null && (page || failed) && (
        <ReplyPanel
          key={reply}
          screen={screen}
          taskKey={taskKey}
          messageId={reply}
          onClose={() => {
            setReply(null);
            forget();
            // Back to the link that opened it.
            requestAnimationFrame(() => opener.current?.focus());
          }}
        />
      )}
      {failed && (
        <>
          <div className="alert alert-danger withicon" role="alert">
            <TaskIcon name="warn" />
            <strong>We could not load the history.</strong>
          </div>
          <div className="actions">
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => again(last)}
            >
              Try again
            </button>
          </div>
        </>
      )}
      {!failed && page?.more && (
        <div className="actions">
          <button
            className="btn btn-secondary"
            type="button"
            disabled={loading}
            onClick={() => again(last)}
          >
            {loading ? "Loading..." : "Show older changes"}
          </button>
        </div>
      )}
    </>
  );
}
