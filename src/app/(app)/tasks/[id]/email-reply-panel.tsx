"use client";

// The original reply behind a History entry (E10 S85 mockup): sender, time,
// subject, how it was read, and the plain text that was stored. It opens under
// the History list and loads on its own, so a failure here leaves the task and
// its History working. Focus moves to the heading when it opens; Close hands it
// back to the "View reply" button.
import { unstable_rethrow } from "next/navigation";
import { Fragment, useCallback, useEffect, useId, useRef, useState } from "react";
import type { ReplyView } from "@/server/work/email-reply";
import { TaskIcon } from "../task-icon";
import { loadReply } from "./actions";

type State =
  | { state: "loading" }
  | { state: "ok"; reply: ReplyView }
  | { state: "removed" }
  | { state: "denied" }
  | { state: "error" };

export function ReplyPanel({
  screen,
  taskKey,
  messageId,
  onClose,
}: {
  screen: string;
  taskKey: string;
  messageId: string;
  onClose: () => void;
}) {
  const [shown, setShown] = useState<State>({ state: "loading" });
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  // Only the newest request may change anything.
  const turn = useRef(0);

  // State is set only once the answer is here.
  const load = useCallback(() => {
    const mine = ++turn.current;
    return loadReply(screen, taskKey, messageId).then(
      (result) => {
        if (mine !== turn.current) return;
        if (result.status === "stale") return window.location.reload();
        if (result.status === "ok") setShown({ state: "ok", reply: result.reply });
        else if (result.status === "removed") setShown({ state: "removed" });
        else if (result.status === "denied") setShown({ state: "denied" });
        else setShown({ state: "error" });
      },
      (error) => {
        unstable_rethrow(error); // The redirect to sign in.
        if (mine === turn.current) setShown({ state: "error" });
      },
    );
  }, [screen, taskKey, messageId]);

  // Once, when the panel opens (it starts as "loading").
  useEffect(() => {
    void load();
  }, [load]);

  function again() {
    setShown({ state: "loading" });
    void load();
  }

  useEffect(() => {
    if (shown.state !== "loading") heading.current?.focus();
  }, [shown.state]);

  const close = (
    <button className="btn btn-secondary btn-small es-close" type="button" onClick={onClose}>
      Close
    </button>
  );

  if (shown.state === "loading") {
    return (
      <section className="panel es er" aria-labelledby={id} aria-busy="true">
        <div className="es-head">
          <div>
            <h3 id={id}>Original reply</h3>
            <p className="muted">Loading the message</p>
          </div>
          <button className="btn btn-secondary btn-small es-close" type="button" aria-disabled="true">
            Close
          </button>
        </div>
        <div aria-hidden="true">
          {["60%", "80%", "45%"].map((width) => (
            <span className="skel" key={width} style={{ width }} />
          ))}
          <span className="skel" style={{ height: 90 }} />
        </div>
      </section>
    );
  }

  if (shown.state === "error") {
    return (
      <section className="panel es er" aria-labelledby={id}>
        <div className="es-head">
          <div>
            <h3 id={id} tabIndex={-1} ref={heading}>
              Original reply
            </h3>
          </div>
          {close}
        </div>
        <div className="alert alert-danger es-alert withicon" role="alert">
          <TaskIcon name="warn" />
          <div>
            <p>
              <strong>The reply could not be loaded.</strong> The History entry above is not
              affected. Check your connection and try again.
            </p>
            <div className="actions">
              <button className="btn btn-secondary btn-small" type="button" onClick={again}>
                Try again
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (shown.state === "removed" || shown.state === "denied") {
    return (
      <section className="panel es er" aria-labelledby={id}>
        <div className="es-head">
          <div>
            <h3 id={id} tabIndex={-1} ref={heading}>
              Original reply
            </h3>
          </div>
          {close}
        </div>
        <div className="alert alert-warning es-alert withicon" role="note">
          <TaskIcon name={shown.state === "removed" ? "info" : "lock"} />
          {shown.state === "removed" ? (
            <div>
              <strong>The original reply is no longer available.</strong> Its text was
              removed after 30 days and cannot be restored. The History entry is unchanged.
            </div>
          ) : (
            <div>
              <strong>You do not have access to this reply.</strong> Only an Admin, the
              client&apos;s Manager or the task owner can read it.
            </div>
          )}
        </div>
      </section>
    );
  }

  const { reply } = shown;
  const whatsapp = reply.channel === "WHATSAPP";
  return (
    <section className="panel es er" aria-labelledby={id}>
      <div className="es-head">
        <div>
          <h3 id={id} tabIndex={-1} ref={heading}>
            {whatsapp ? "Original message" : "Original reply"}
          </h3>
          <p className="muted">
            {whatsapp
              ? "Exactly what was received, as text."
              : "Exactly what was received, as plain text."}
          </p>
        </div>
        {close}
      </div>
      <p className="es-meta">
        <strong>From</strong> {reply.from}
        {whatsapp && " (WhatsApp, number not shown)"}
        <br />
        <strong>Received</strong> {reply.received}
        {(!whatsapp || reply.subject !== "") && (
          <>
            <br />
            <strong>{whatsapp ? "In reply to" : "Subject"}</strong>{" "}
            <span className="es-subject">{reply.subject}</span>
          </>
        )}
        {reply.readAs && (
          <>
            <br />
            <strong>Read as</strong> <span className="badge">{reply.readAs}</span>
          </>
        )}
        {reply.attached.map((version) => (
          <Fragment key={version}>
            <br />
            <strong>Attached</strong> <span className="badge">{version}</span>
          </Fragment>
        ))}
      </p>
      <pre className="es-text" tabIndex={0} aria-label={whatsapp ? "Message text" : "Reply text"}>
        {reply.text}
      </pre>
      <p className="small muted">
        {whatsapp
          ? reply.attached.length > 0
            ? "The text is kept for 30 days. The file stays on the task until someone removes it, like any version."
            : "Text only. Kept for 30 days."
          : "Plain text only. Quoted history and signatures are not read."}
      </p>
    </section>
  );
}
