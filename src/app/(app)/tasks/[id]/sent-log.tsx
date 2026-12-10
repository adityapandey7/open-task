"use client";

// "Request sent": what was sent to each client user, by email and WhatsApp, in
// the Status panel (S42 mockup). Loaded on its own so that a failure here never
// hides the panel's controls. Retry is offered to the people who may send.
// Phone numbers are never shown.
import { unstable_rethrow } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import type {
  SentChannel,
  SentPerson,
  SentView,
} from "@/server/work/approval-messages";
import { loadSentMessages, retrySentMessage } from "./actions";

type Channel = "email" | "whatsapp";

/** How often the list refreshes itself while a message is still going out. */
const POLL_MS = 3000;

const WHY: Record<Channel, string> = {
  email: "The email could not be delivered.",
  whatsapp: "The WhatsApp service did not accept it.",
};

function Status({
  channel,
  message,
  retrying,
  error,
  label,
  onRetry,
}: {
  channel: Channel;
  message: SentChannel | null;
  retrying: boolean;
  error: boolean;
  label: string;
  onRetry: () => void;
}) {
  const name = channel === "email" ? "Email" : "WhatsApp";
  if (!message) {
    return (
      <div className="req-ch">
        <span className="lab">{name}</span>
        <span className="st skip">&ndash; Not sent</span>
      </div>
    );
  }
  const { state } = message;
  return (
    <div className="req-ch">
      <span className="lab">{name}</span>
      {retrying ? (
        <span className="st wait">Retrying...</span>
      ) : state === "sent" ? (
        <span className="st ok">&#10003; Sent</span>
      ) : state === "failed" ? (
        <span className="st bad">&#10005; Failed</span>
      ) : state === "queued" ? (
        <span className="st wait">&#8943; Sending</span>
      ) : (
        <span className="st skip">&ndash; Not sent</span>
      )}
      {state === "skipped" && (
        <span className="why">Has not turned on WhatsApp.</span>
      )}
      {state === "failed" && !retrying && (
        <span className="why">{WHY[channel]}</span>
      )}
      {error && !retrying && (
        <span className="retry-err" role="alert">
          Still could not send. Try again in a few minutes.
        </span>
      )}
      {(message.retryable || retrying) && (
        <button
          type="button"
          className="btn btn-secondary btn-small"
          disabled={retrying}
          aria-busy={retrying || undefined}
          aria-label={
            retrying
              ? undefined
              : `Retry ${channel === "email" ? "email" : "WhatsApp"} to ${label}`
          }
          onClick={onRetry}
        >
          {retrying && <span className="spinner dark" aria-hidden="true" />}
          {retrying ? "Retrying..." : "Retry"}
        </button>
      )}
    </div>
  );
}

function Person({
  person,
  retrying,
  failedAgain,
  onRetry,
}: {
  person: SentPerson;
  retrying: string | null;
  failedAgain: ReadonlySet<string>;
  onRetry: (message: SentChannel, channel: Channel, to: string) => void;
}) {
  return (
    <li className="req-msg">
      <div className="nm">
        {person.name}
        {person.name !== person.email && <span>{person.email}</span>}
      </div>
      {(["email", "whatsapp"] as const).map((channel) => {
        const message =
          channel === "email" ? person.emailMessage : person.whatsapp;
        return (
          <Status
            key={channel}
            channel={channel}
            message={message}
            label={person.name}
            retrying={message !== null && retrying === message.id}
            error={message !== null && failedAgain.has(message.id)}
            onRetry={() => message && onRetry(message, channel, person.name)}
          />
        );
      })}
    </li>
  );
}

async function fetchView(
  screen: string,
  taskKey: string,
): Promise<
  { kind: "ok"; view: SentView } | { kind: "none" } | { kind: "failed" }
> {
  try {
    const result = await loadSentMessages(screen, taskKey);
    if (result.status === "ok") return { kind: "ok", view: result.view };
    return result.status === "denied" ? { kind: "none" } : { kind: "failed" };
  } catch (error) {
    unstable_rethrow(error);
    return { kind: "failed" };
  }
}

export function SentLog({
  screen,
  taskKey,
  client,
}: {
  screen: string;
  taskKey: string;
  client: string;
}) {
  const heading = useId();
  const [view, setView] = useState<SentView | null>(null);
  const [state, setState] = useState<"loading" | "failed" | "ready" | "none">(
    "loading",
  );
  const [retrying, setRetrying] = useState<string | null>(null);
  const [failedAgain, setFailedAgain] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);

  // Bumped to read the list again.
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    void fetchView(screen, taskKey).then((result) => {
      if (!live) return;
      if (result.kind === "ok") {
        setView(result.view);
        setState("ready");
      } else if (result.kind === "none") setState("none");
      // A failed refresh keeps the list that is showing.
      else setState((now) => (now === "ready" ? now : "failed"));
    });
    return () => {
      live = false;
    };
  }, [screen, taskKey, tick]);

  // Rows still queued: look again until the provider has answered.
  const waiting =
    view?.people.some(
      (person) =>
        person.emailMessage?.state === "queued" ||
        person.whatsapp?.state === "queued",
    ) ?? false;
  useEffect(() => {
    if (!waiting || retrying) return;
    const timer = setTimeout(() => setTick((now) => now + 1), POLL_MS);
    return () => clearTimeout(timer);
  }, [waiting, retrying, view]);

  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  async function retry(message: SentChannel, channel: Channel, to: string) {
    if (retrying) return;
    setRetrying(message.id);
    setNotice(null);
    try {
      const result = await retrySentMessage(screen, taskKey, message.id);
      if (result.status === "stale") return window.location.reload();
      if (result.status === "failed") {
        setFailedAgain((now) => new Set(now).add(message.id));
        return;
      }
      if (result.view) setView(result.view);
      const { outcome } = result;
      if (outcome.status === "denied") return setState("none");
      const what = channel === "email" ? "email" : "WhatsApp message";
      if (outcome.status === "ok" && outcome.result === "failed") {
        setFailedAgain((now) => new Set(now).add(message.id));
      } else {
        setFailedAgain((now) => {
          const next = new Set(now);
          next.delete(message.id);
          return next;
        });
        if (outcome.status === "ok" && outcome.result === "sent") {
          setNotice(`The ${what} to ${to} went out.`);
        }
      }
    } catch (error) {
      unstable_rethrow(error);
      setFailedAgain((now) => new Set(now).add(message.id));
    } finally {
      setRetrying(null);
    }
  }

  if (state === "none") return null;
  const when = view
    ? `${view.sentAt}.${view.expires ? ` Links expire ${view.expires}.` : ""}${view.retriedAt ? ` Retried ${view.retriedAt}.` : ""}`
    : "";

  return (
    <section className="req-sent" aria-labelledby={heading}>
      <h3 id={heading}>
        Request sent {when && <span className="when">{when}</span>}
      </h3>
      {notice && (
        <div
          className="alert alert-info"
          role="status"
          tabIndex={-1}
          ref={noticeRef}
        >
          <strong>Sent.</strong> {notice}
        </div>
      )}
      {state === "loading" && (
        <div aria-busy="true">
          <ul className="req-msgs" aria-hidden="true">
            {[0, 1].map((row) => (
              <li className="skrow" key={row}>
                <span className="skel" style={{ width: row ? "35%" : "40%" }} />
                <span className="skel" style={{ width: row ? "70%" : "75%" }} />
              </li>
            ))}
          </ul>
          <p className="req-fine" role="status">
            Loading what was sent...
          </p>
        </div>
      )}
      {state === "failed" && (
        <>
          <div className="alert alert-danger" role="alert">
            <strong>Could not load what was sent.</strong> The request itself
            is unaffected.
          </div>
          <div className="srow">
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={() => {
                setState("loading");
                setTick((now) => now + 1);
              }}
            >
              Try again
            </button>
          </div>
        </>
      )}
      {state === "ready" && view && view.people.length === 0 && (
        <div className="req-empty">
          <strong>No messages were sent for this request.</strong>
          It was sent before email and WhatsApp were switched on. {client} can
          see it in their portal.
        </div>
      )}
      {state === "ready" && view && view.people.length > 0 && (
        <>
          <ul className="req-msgs">
            {view.people.map((person) => (
              <Person
                key={person.id}
                person={person}
                retrying={retrying}
                failedAgain={failedAgain}
                onRetry={(message, channel, to) =>
                  void retry(message, channel, to)
                }
              />
            ))}
          </ul>
          <p className="req-fine">
            &quot;Sent&quot; means our provider accepted the message, not that
            the person has read it.
          </p>
        </>
      )}
    </section>
  );
}
