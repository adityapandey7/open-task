"use client";

// The Source panel of a task an email created (E10 S82 mockup): who sent it, when,
// to which address, and a button that opens the original message under it. The
// panel loads apart from the task, so a failure here leaves the task working.
import { unstable_rethrow } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { skippedHeading } from "@/lib/email-task";
import type { OriginalView, SourceView } from "@/server/work/email-source";
import { TaskIcon } from "../task-icon";
import { loadEmailSource, loadOriginalMessage } from "./actions";

/** What shows while the Source loads apart from the page. */
export function SourceLoading() {
  return (
    <section className="panel es" aria-labelledby="es-loading" aria-busy="true">
      <div className="es-head">
        <span className="es-chip" aria-hidden="true" />
        <div>
          <h2 id="es-loading">Created from email</h2>
          <span className="sr">Loading source</span>
        </div>
      </div>
      <div aria-hidden="true">
        {["70%", "45%", "60%", "80%"].map((width) => (
          <span className="skel" key={width} style={{ width }} />
        ))}
      </div>
    </section>
  );
}

type Original =
  | { state: "closed" }
  | { state: "loading" }
  | { state: "ok"; view: OriginalView }
  | { state: "denied" }
  | { state: "error" };

export function SourcePanel({
  screen,
  taskKey,
  initial,
}: {
  screen: string;
  taskKey: string;
  /** Null if the source could not be loaded with the page. */
  initial: SourceView | null;
}) {
  const headingId = useId();
  const whyId = useId();
  const panelId = useId();
  const [source, setSource] = useState<SourceView | null>(initial);
  const [loadFailed, setLoadFailed] = useState(initial === null);
  const [retrying, setRetrying] = useState(false);
  const [original, setOriginal] = useState<Original>({ state: "closed" });
  const button = useRef<HTMLButtonElement>(null);
  const originalHeading = useRef<HTMLHeadingElement>(null);
  // Only the newest request may change anything.
  const turn = useRef(0);

  // Focus moves to the panel's heading when it opens, and back on Close.
  useEffect(() => {
    if (original.state === "ok" || original.state === "denied") {
      originalHeading.current?.focus();
    }
  }, [original.state]);

  async function reload() {
    setRetrying(true);
    try {
      const result = await loadEmailSource(screen, taskKey);
      if (result.status === "stale") return window.location.reload();
      if (result.status === "ok") {
        setSource(result.source);
        setLoadFailed(false);
      } else if (result.status === "denied") {
        return window.location.reload();
      } else setLoadFailed(true);
    } catch (error) {
      unstable_rethrow(error); // The redirect to sign in.
      setLoadFailed(true);
    }
    setRetrying(false);
  }

  async function open() {
    const mine = ++turn.current;
    setOriginal({ state: "loading" });
    try {
      const result = await loadOriginalMessage(screen, taskKey);
      if (mine !== turn.current) return;
      if (result.status === "stale") return window.location.reload();
      if (result.status === "ok") setOriginal({ state: "ok", view: result.original });
      else if (result.status === "denied") setOriginal({ state: "denied" });
      else if (result.status === "removed") {
        // Gone since the page was drawn: the panel says so and offers no button.
        setSource((shown) => shown && { ...shown, original: "removed" });
        setOriginal({ state: "closed" });
      } else setOriginal({ state: "error" });
    } catch (error) {
      unstable_rethrow(error);
      if (mine === turn.current) setOriginal({ state: "error" });
    }
  }

  function close() {
    turn.current++;
    setOriginal({ state: "closed" });
    button.current?.focus();
  }

  if (loadFailed || !source) {
    return (
      <section className="panel es" aria-labelledby={headingId}>
        <div className="es-head">
          <span className="es-chip">
            <TaskIcon name="mail" />
          </span>
          <div>
            <h2 id={headingId}>Created from email</h2>
          </div>
        </div>
        <div className="alert alert-danger es-alert withicon" role="alert">
          <TaskIcon name="warn" />
          <div>
            <strong>The source of this task did not load.</strong>
            <p>The rest of the task is shown. Try again.</p>
            <div className="actions">
              <button
                className="btn btn-primary btn-small"
                type="button"
                disabled={retrying}
                onClick={() => void reload()}
              >
                {retrying ? "Loading..." : "Try again"}
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const noFiles = source.files.count === 0;
  const added = source.files.count - source.files.skipped.length;
  const opening = original.state === "loading";
  const shown = original.state !== "closed";
  return (
    <>
      <section className="panel es" aria-labelledby={headingId}>
        <div className="es-head">
          <span className="es-chip">
            <TaskIcon name="mail" />
          </span>
          <div>
            <h2 id={headingId}>Created from email</h2>
            <p className="muted">
              Added automatically. Changes to this task do not change the email.
            </p>
          </div>
        </div>
        <dl className="es-facts">
          {source.from !== null && (
            <div>
              <dt>From</dt>
              <dd>{source.from}</dd>
            </div>
          )}
          <div>
            <dt>Received</dt>
            <dd>{source.received}</dd>
          </div>
          <div>
            <dt>Sent to</dt>
            <dd>{source.sentTo}</dd>
          </div>
          {source.subject !== null && (
            <div>
              <dt>Subject</dt>
              <dd className="es-subject">{source.subject}</dd>
            </div>
          )}
          {source.original !== "no-access" && (
            <div>
              <dt>Attachments</dt>
              <dd>
                {noFiles
                  ? "None"
                  : `${source.files.count} ${source.files.count === 1 ? "file" : "files"}${
                      added > 0 ? ", listed below" : ""
                    }`}
              </dd>
            </div>
          )}
        </dl>
        {source.original === "removed" && (
          <div className="alert es-note es-gone" role="note">
            <TaskIcon name="info" />
            <div>
              <strong>The original message is no longer available.</strong> Its
              text was removed and cannot be restored. What was copied into this
              task, its description and attachments, is unchanged.
            </div>
          </div>
        )}
        {source.original !== "no-access" && source.files.skipped.length > 0 && (
          <Skipped files={source.files.skipped} />
        )}
        {source.original === "available" && (
          <div className="es-acts">
            <button
              ref={button}
              className="btn btn-secondary btn-small"
              type="button"
              aria-expanded={shown}
              aria-controls={panelId}
              aria-busy={opening}
              disabled={opening}
              onClick={() => (shown ? close() : void open())}
            >
              {opening ? (
                <span className="spinner dark" aria-hidden="true" />
              ) : (
                <TaskIcon name="doc" size={16} />
              )}
              {opening ? "Loading..." : "View original message"}
            </button>
            <span className="small muted">
              Plain text only. Formatting and images in the email are not kept;
              links stay as plain text.
            </span>
          </div>
        )}
        {source.original === "no-access" && (
          <div className="es-acts">
            <button
              className="btn btn-secondary btn-small"
              type="button"
              aria-disabled="true"
              aria-describedby={whyId}
            >
              <TaskIcon name="lock" size={16} />
              View original message
            </button>
            <span className="small muted" id={whyId}>
              Only an Admin, the client&apos;s Manager or the task owner can
              read the original email. The sender is hidden too.
            </span>
          </div>
        )}
      </section>
      {source.original === "available" && (
        <div id={panelId}>
          {original.state === "loading" && <OriginalLoading />}
          {original.state === "error" && (
            <section className="panel es" aria-labelledby={`${panelId}-h`}>
              <h2 id={`${panelId}-h`}>Original message</h2>
              <div className="alert alert-danger es-alert withicon" role="alert">
                <TaskIcon name="warn" />
                <div>
                  <strong>The original message did not load.</strong>
                  <p>The task itself is fine. Check your connection and try again.</p>
                  <div className="actions">
                    <button
                      className="btn btn-primary btn-small"
                      type="button"
                      onClick={() => void open()}
                    >
                      Try again
                    </button>
                    <button className="btn btn-secondary btn-small" type="button" onClick={close}>
                      Close
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}
          {original.state === "denied" && (
            <section className="panel es" aria-labelledby={`${panelId}-h`}>
              <h2 id={`${panelId}-h`} tabIndex={-1} ref={originalHeading}>
                Original message
              </h2>
              <div className="alert alert-warning es-alert withicon" role="alert">
                <TaskIcon name="lock" />
                <div>
                  <strong>You do not have access to this message.</strong> Ask an
                  Admin or the task owner if you need it. This can happen if your
                  access changed while the page was open.
                </div>
              </div>
              <div className="actions">
                <button className="btn btn-secondary btn-small" type="button" onClick={close}>
                  Close
                </button>
              </div>
            </section>
          )}
          {original.state === "ok" && (
            <OriginalPanel
              id={`${panelId}-h`}
              taskKey={taskKey}
              view={original.view}
              heading={originalHeading}
              onClose={close}
            />
          )}
        </div>
      )}
    </>
  );
}

function Skipped({ files }: { files: SourceView["files"]["skipped"] }) {
  return (
    <div className="alert alert-warning es-note" role="note">
      <TaskIcon name="warn" />
      <div>
        <p>
          <strong>{skippedHeading(files.length)}</strong>
        </p>
        <ul>
          {files.map((file, index) => (
            <li key={`${index}-${file.name}`}>
              {file.name} {file.words}.
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function OriginalLoading() {
  return (
    <section className="panel es" aria-busy="true" aria-label="Original message">
      <h2>Original message</h2>
      <p className="muted" role="status">
        <span className="spinner dark" aria-hidden="true" /> Loading the original message...
      </p>
      <div aria-hidden="true">
        <span className="skel" style={{ width: "60%" }} />
        <span className="skel" style={{ height: 120 }} />
        <span className="skel" style={{ width: "40%" }} />
      </div>
    </section>
  );
}

const LONG_TEXT = 1_200;

function OriginalPanel({
  id,
  taskKey,
  view,
  heading,
  onClose,
}: {
  id: string;
  taskKey: string;
  view: OriginalView;
  heading: React.RefObject<HTMLHeadingElement | null>;
  onClose: () => void;
}) {
  const long = view.text.length > LONG_TEXT;
  return (
    <section className="panel es" aria-labelledby={id}>
      <div className="es-head">
        <div>
          <h2 id={id} tabIndex={-1} ref={heading}>
            Original message
          </h2>
          <p className="muted">Exactly what was received, as plain text.</p>
        </div>
        <button className="btn btn-secondary btn-small es-close" type="button" onClick={onClose}>
          Close
        </button>
      </div>
      <p className="es-meta">
        <strong>From</strong> {view.from}
        <br />
        <strong>Received</strong> {view.received}
        <br />
        <strong>Subject</strong> <span className="es-subject">{view.subject}</span>
      </p>
      <div className={long ? "es-fade" : undefined}>
        <pre className="es-text" tabIndex={0} aria-label="Message text">
          {view.text}
        </pre>
      </div>
      {long && (
        <p className="small muted">
          Showing the first part. Scroll the box to read all of it.{" "}
          {view.text.length.toLocaleString("en-US")} characters.
        </p>
      )}
      <p className="small muted">
        Formatting and images in the body were removed when the email was
        received. Links stay as plain text and are never opened for you.
      </p>
      {(view.files.length > 0 || view.skipped.length > 0) && (
        <h3 className="es-h3">
          Attachments ({view.files.length + view.skipped.length})
        </h3>
      )}
      {view.files.map((file) => (
        <div className="es-clip" key={file.id}>
          <div className="nm">
            {file.name}
            <small>{file.detail}</small>
          </div>
          <a
            className="btn btn-secondary btn-small"
            href={`/api/tasks/${taskKey}/files/${file.id}`}
            download
          >
            Download
          </a>
        </div>
      ))}
      {view.skipped.length > 0 && <Skipped files={view.skipped} />}
    </section>
  );
}
