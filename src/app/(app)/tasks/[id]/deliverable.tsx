"use client";

// The Deliverable panel (S22, S34): every version of the task's file or link,
// newest first, with the decision made on each, and adding a new version.
import { useRouter } from "next/navigation";
import {
  startTransition,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type Ref,
} from "react";
import {
  checkLink,
  extensionOf,
  FILE_HINT,
  FILE_TYPES,
  fileProblem,
  sizeLabel,
} from "@/lib/deliverable";
import { versionTitle } from "@/lib/deliverable-versions";
import type {
  DecisionView,
  DeliverableView,
  LatestVersion,
  VersionView,
} from "@/server/work/deliverables";
import { Modal } from "../../people/modal";
import { loadAfresh, useAction } from "../../people/use-action";
import { WhatsAppMark } from "../email-mark";
import { TaskIcon } from "../task-icon";
import { removeDeliverable, saveDeliverableLink } from "./actions";
import { ReplyPanel } from "./email-reply-panel";
import { useEnded } from "./gate";

type Source = "file" | "link";

type Notice = { ok: boolean; text: string } | null;

/** Where a failed attempt left off: the same file or link, ready to try again. */
type Failure = { text: string } | null;

const small = "btn btn-secondary btn-small";

export function Deliverable({
  screen,
  taskKey,
  versions,
  nextVersion,
  awaiting,
  edit,
  client,
}: { screen: string; taskKey: string } & DeliverableView) {
  const [adding, setAdding] = useState<Source | null>(null);
  const [removing, setRemoving] = useState<VersionView | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  // The WhatsApp message a version came with, shown under the list (E10 S89).
  const [message, setMessage] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  // Moves focus to the heading of a version that was just added.
  const focusAfter = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const top = versions[0]?.id ?? "";

  useEffect(() => {
    if (focusAfter.current !== null && top !== focusAfter.current) {
      focusAfter.current = null;
      heading.current?.focus();
    }
  }, [top]);

  const count = versions.length;
  const addButton = (label: string, source: Source, primary: boolean) => (
    <button
      type="button"
      className={primary ? "btn btn-primary" : "btn btn-secondary"}
      onClick={() => {
        setNotice(null);
        setAdding(source);
      }}
    >
      {label}
    </button>
  );

  if (count === 0) {
    return (
      <section className="panel" aria-label="Deliverable">
        <h2>Deliverable</h2>
        <p className="muted">No deliverable yet.</p>
        {edit && (
          <div className="actions">
            {addButton("Add a file", "file", true)}
            {addButton("Add a link", "link", false)}
          </div>
        )}
        {notice && <Message notice={notice} />}
        {adding && (
          <AddVersion
            screen={screen}
            taskKey={taskKey}
            first={adding}
            latestId=""
            nextVersion={nextVersion}
            awaiting={null}
            client={client}
            onClose={() => setAdding(null)}
            onAdded={(version) => {
              focusAfter.current = top;
              setAdding(null);
              setNotice({ ok: true, text: `Version ${version} added.` });
            }}
          />
        )}
      </section>
    );
  }

  return (
    <section className="panel" aria-label="Deliverable">
      <div className="sechead">
        <h2>
          Deliverable{" "}
          <span className="count">
            {count} {count === 1 ? "version" : "versions"}
          </span>
        </h2>
        {edit && (
          <button
            type="button"
            className="btn btn-primary btn-small"
            onClick={() => {
              setNotice(null);
              setAdding("file");
            }}
          >
            Add new version
          </button>
        )}
      </div>
      {notice && <Message notice={notice} />}
      <ol className="vers" aria-label="Versions, newest first">
        {versions.map((version, index) => (
          <Version
            key={version.id}
            version={version}
            taskKey={taskKey}
            client={client}
            edit={edit}
            headingRef={index === 0 ? heading : undefined}
            opened={!!version.via && message === version.via.messageId}
            onRemove={() => {
              setNotice(null);
              setRemoving(version);
            }}
            onMessage={(button) => {
              opener.current = button;
              setMessage(
                message === version.via?.messageId ? null : (version.via?.messageId ?? null),
              );
            }}
          />
        ))}
      </ol>
      {message !== null && (
        <ReplyPanel
          key={message}
          screen={screen}
          taskKey={taskKey}
          messageId={message}
          onClose={() => {
            setMessage(null);
            // Back to the button that opened it.
            requestAnimationFrame(() => opener.current?.focus());
          }}
        />
      )}
      {adding && (
        <AddVersion
          screen={screen}
          taskKey={taskKey}
          first={adding}
          latestId={top}
          nextVersion={nextVersion}
          awaiting={awaiting}
          client={client}
          onClose={() => setAdding(null)}
          onAdded={(version) => {
            focusAfter.current = top;
            setAdding(null);
            setNotice({ ok: true, text: `Version ${version} added.` });
          }}
        />
      )}
      {removing && (
        <RemoveVersion
          screen={screen}
          taskKey={taskKey}
          version={removing}
          previous={versions[1]?.version ?? null}
          client={client}
          onClose={() => setRemoving(null)}
          onDone={(text, ok) => {
            setRemoving(null);
            setNotice({ ok, text });
          }}
        />
      )}
    </section>
  );
}

function Message({ notice }: { notice: NonNullable<Notice> }) {
  return notice.ok ? (
    <p className="ok" role="status">
      {notice.text}
    </p>
  ) : (
    <div className="alert alert-danger" role="alert">
      <strong>{notice.text}</strong>
    </div>
  );
}

/**
 * A small picture of a WhatsApp photo (E10 S89 mockup), read through the same
 * checked address as Download. Pressing it downloads the photo, as the button
 * below does, so the keyboard and a screen reader are not offered it twice.
 */
function Thumbnail({ href }: { href: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <a className="vthumb" href={href} tabIndex={-1} aria-hidden="true">
      {failed ? (
        <TaskIcon name="photo" size={24} />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- a private file
        <img
          src={href}
          alt=""
          loading="lazy"
          // It may have failed before the page could listen.
          ref={(image) => {
            if (image?.complete && image.naturalWidth === 0) setFailed(true);
          }}
          onError={() => setFailed(true)}
        />
      )}
    </a>
  );
}

function Version({
  version,
  taskKey,
  client,
  edit,
  headingRef,
  opened,
  onRemove,
  onMessage,
}: {
  version: VersionView;
  taskKey: string;
  client: string | null;
  edit: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
  /** The message this version came with is open below. */
  opened: boolean;
  onRemove: () => void;
  onMessage: (opener: HTMLButtonElement) => void;
}) {
  const title = versionTitle(version.version, version.current);
  const shared = version.sharedAt !== null;
  const who = client ?? "the client";
  const extension = version.kind === "file" ? extensionOf(version.name) : null;
  // Only what came by WhatsApp: a photo nobody has looked at yet (E10 S89).
  const photo =
    version.via !== null &&
    extension !== null &&
    FILE_TYPES[extension].mime.startsWith("image/");
  return (
    <li
      className={version.current ? "ver is-current" : "ver"}
      aria-labelledby={`version-${version.id}`}
    >
      <div className="vhead">
        <h3 id={`version-${version.id}`} tabIndex={-1} ref={headingRef}>
          {title}
        </h3>
        <span className={shared ? "badge shared" : "badge plain"}>
          {shared ? "Shared with client" : "Internal only"}
        </span>
        {version.via && <WhatsAppMark />}
      </div>
      <div className={photo ? "vrow" : undefined}>
        {photo && <Thumbnail href={`/api/tasks/${taskKey}/files/${version.id}`} />}
        <div>
          {version.kind === "file" ? (
            <strong className="vfile">{version.name}</strong>
          ) : (
            <strong className="vfile">
              <a href={version.url} target="_blank" rel="noopener noreferrer">
                {version.url}
              </a>
            </strong>
          )}
          <p className="vmeta">
            {version.kind === "file"
              ? `${version.type}, ${sizeLabel(version.size)}. `
              : `Link on ${version.host}. Opens in a new tab. `}
            Added by {version.addedBy}, {version.addedAt}.{" "}
            {shared
              ? `Shared with ${who}, ${version.sharedAt}.`
              : "Not shared with the client yet."}
            {version.via?.view && (
              <>
                {" "}
                <button
                  type="button"
                  className="btn btn-link btn-small"
                  aria-expanded={opened}
                  onClick={(event) => onMessage(event.currentTarget)}
                >
                  View message
                </button>
              </>
            )}
          </p>
        </div>
      </div>
      {version.decision && <Decision decision={version.decision} client={client} />}
      <div className="vacts">
        {version.kind === "file" ? (
          // A plain link: the server decides, and sends it as a download.
          <a
            className={small}
            href={`/api/tasks/${taskKey}/files/${version.id}`}
            aria-label={`Download version ${version.version}`}
          >
            Download
          </a>
        ) : (
          <a
            className={small}
            href={version.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open version ${version.version}`}
          >
            Open
          </a>
        )}
        {edit && version.removal === "removable" && (
          <button type="button" className={small} onClick={onRemove}>
            Remove version {version.version}
          </button>
        )}
      </div>
      {edit && version.removal === "shared" && (
        <p className="vwhy">
          Cannot be removed. It was shared with {who} on {version.sharedOn}, so
          it stays in the history.
        </p>
      )}
      {edit && version.removal === "newer" && (
        <p className="vwhy">Cannot be removed. A newer version has been added.</p>
      )}
    </li>
  );
}

function Decision({
  decision,
  client,
}: {
  decision: DecisionView;
  client: string | null;
}) {
  if (decision.status === "pending") {
    return (
      <div className="decision pending">
        <p>
          <strong className="tag">Awaiting decision.</strong>
          Sent to {client ?? "the client"} by {decision.sentBy}, {decision.sentAt}
        </p>
      </div>
    );
  }
  if (decision.status === "superseded") {
    return (
      <div className="decision superseded">
        <p>
          <strong className="tag">
            {decision.byVersion === null
              ? "Superseded"
              : `Superseded by version ${decision.byVersion}`}
          </strong>
        </p>
      </div>
    );
  }
  const verb =
    decision.status === "approved" ? "Approved by" : "Changes requested by";
  return (
    <div className={`decision ${decision.status}`}>
      <p>
        <strong className="tag">
          {verb} {decision.by}
          {decision.company ? ` (${decision.company})` : ""}, {decision.at}
        </strong>
      </p>
      {decision.note && <blockquote>{decision.note}</blockquote>}
    </div>
  );
}

function RemoveVersion({
  screen,
  taskKey,
  version,
  previous,
  client,
  onClose,
  onDone,
}: {
  screen: string;
  taskKey: string;
  version: VersionView;
  /** The version that becomes the current one, if any. */
  previous: number | null;
  client: string | null;
  onClose: () => void;
  onDone: (text: string, ok: boolean) => void;
}) {
  const { busy, run } = useAction();
  const ended = useEnded();
  const label = version.kind === "file" ? version.name : version.url;
  const refused = `Version ${version.version} was not removed.`;
  const [failed, setFailed] = useState(false);

  function remove() {
    setFailed(false);
    void run(
      () => removeDeliverable(screen, taskKey, version.id),
      (result) => {
        if (result.status === "denied") return ended("remove");
        if (result.status === "shared") {
          return onDone(
            `${refused} It has just been shared with ${client ?? "the client"}, so it can no longer be removed.`,
            false,
          );
        }
        if (result.status === "conflict") {
          return onDone(`${refused} The versions have changed. Please try again.`, false);
        }
        onDone(`Version ${version.version} removed.`, true);
      },
      () => setFailed(true),
    );
  }

  return (
    <Modal
      title={`Remove version ${version.version}?`}
      busy={busy}
      onClose={onClose}
    >
      {(close) => (
        <>
          <p>
            <strong>{label}</strong> will be removed from {taskKey}. It was
            never shared with {client ?? "the client"}.{" "}
            {previous === null
              ? `The task will have no deliverable, and the next one you add will be version ${version.version}.`
              : `Version ${previous} becomes the current version, and the next one you add will be version ${version.version}.`}
          </p>
          {failed && (
            <div className="alert alert-danger" role="alert">
              <strong>{refused}</strong> Please try again.
            </div>
          )}
          <div className="dfoot">
            <button
              type="button"
              className="btn btn-secondary"
              data-autofocus
              disabled={busy}
              onClick={close}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={remove}
            >
              {busy && <span className="spinner" aria-hidden="true" />}
              {busy ? "Removing..." : `Remove version ${version.version}`}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

function AddVersion({
  screen,
  taskKey,
  first,
  latestId,
  nextVersion,
  awaiting,
  client,
  onClose,
  onAdded,
}: {
  screen: string;
  taskKey: string;
  first: Source;
  latestId: string;
  nextVersion: number;
  awaiting: number | null;
  client: string | null;
  onClose: () => void;
  onAdded: (version: number) => void;
}) {
  const [source, setSource] = useState<Source>(first);
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure>(null);
  const [uploading, setUploading] = useState(false);
  // What another person added while this dialog was open.
  const [overtaken, setOvertaken] = useState<LatestVersion | null>(null);
  const { busy: sending, run } = useAction();
  const ended = useEnded();
  const router = useRouter();
  const picker = useRef<HTMLInputElement>(null);
  const busy = sending || uploading;
  const expected = overtaken?.id ?? latestId;
  const number = overtaken ? overtaken.version + 1 : nextVersion;
  const earlier = Array.from({ length: number - 1 }, (_, i) => i + 1);

  function overtakenBy(latest: LatestVersion | null) {
    if (!latest) return window.location.reload();
    setOvertaken(latest);
    setFailure(null);
    // The list behind the dialog is brought up to date as well.
    startTransition(() => router.refresh());
  }

  function upload(chosen: File, replaces: string, version: number) {
    const xhr = new XMLHttpRequest();
    const failed = () => {
      setUploading(false);
      setFailure({ text: failureText(earlier.at(-1) ?? null) });
    };
    setUploading(true);
    setFailure(null);
    xhr.open("POST", `/api/tasks/${taskKey}/deliverable`);
    xhr.setRequestHeader("content-type", "application/octet-stream");
    xhr.setRequestHeader(
      "x-file-name",
      encodeURIComponent(chosen.name.toWellFormed()),
    );
    xhr.setRequestHeader("x-screen", screen);
    xhr.setRequestHeader("x-replaces", replaces);
    xhr.onerror = failed;
    xhr.onload = () => {
      let result: {
        status?: string;
        error?: string;
        latest?: LatestVersion | null;
      } = {};
      try {
        result = JSON.parse(xhr.responseText);
      } catch {
        // Not our answer: treated as a failure below.
      }
      if (result.status === "ok") {
        // Together, so that the old list is never shown as the new.
        return startTransition(() => {
          router.refresh();
          setUploading(false);
          onAdded(version);
        });
      }
      if (result.status === "signed-out") {
        return loadAfresh("/sign-in?notice=required");
      }
      if (result.status === "stale") return window.location.reload();
      setUploading(false);
      if (result.status === "denied") return ended("attach");
      if (result.status === "conflict") return overtakenBy(result.latest ?? null);
      if (result.status === "invalid") return setError(result.error ?? null);
      failed();
    };
    xhr.send(chosen);
  }

  function sendLink(value: string, replaces: string, version: number) {
    setFailure(null);
    void run(
      () => saveDeliverableLink(screen, taskKey, value, replaces),
      (result) => {
        if (result.status === "denied") return ended("attach");
        if (result.status === "conflict") return overtakenBy(result.latest);
        if (result.status === "invalid") return setError(result.error);
        onAdded(version);
      },
      () => setFailure({ text: failureText(earlier.at(-1) ?? null) }),
    );
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (source === "file") {
      if (!file) return setError("Choose a file to add, or add a link instead.");
      const problem = fileProblem(file.name, file.size);
      setError(problem);
      if (problem) return;
      upload(file, expected, number);
    } else {
      if (url.trim() === "") return setError("Enter a link.");
      const checked = checkLink(url);
      setError(checked.status === "invalid" ? checked.error : null);
      if (checked.status === "invalid") return;
      sendLink(url, expected, number);
    }
  }

  const choose = (next: Source) => {
    setSource(next);
    setError(null);
    setFailure(null);
  };
  const problem = error && (
    <p className="error-text" id="version-error" role="alert">
      {error}
    </p>
  );
  const described = error ? "version-error" : undefined;
  const choice = (value: Source, label: string): ReactNode => (
    <label className={source === value ? "choice on" : "choice"}>
      <input
        type="radio"
        name="version-source"
        checked={source === value}
        disabled={busy}
        onChange={() => choose(value)}
      />
      <span>{label}</span>
    </label>
  );

  return (
    <Modal title="Add new version" busy={busy} onClose={onClose}>
      {(close) => (
        <form noValidate onSubmit={submit}>
          {overtaken && (
            <div className="alert alert-warning" role="alert">
              <strong>
                Version {overtaken.version} was just added by {overtaken.by}.
              </strong>{" "}
              Yours will be added as version {number}.
            </div>
          )}
          <p>
            This will be <strong>version {number}</strong> of {taskKey}.{" "}
            {earlier.length === 0
              ? ""
              : earlier.length === 1
                ? "Version 1 stays in the history. "
                : `Versions ${earlier.slice(0, -1).join(", ")} and ${earlier.at(-1)} stay in the history. `}
            It is internal only until you send it to the client.
          </p>
          {awaiting !== null && !overtaken && (
            <div className="alert alert-warning" role="note">
              Version {awaiting} is still awaiting {client ?? "the client"}&apos;s
              decision. It stays that way until you send this version to the
              client, then it is marked Superseded.
            </div>
          )}
          <fieldset className="roles">
            <legend>Add as</legend>
            {choice("file", "A file")}
            {choice("link", "A link")}
          </fieldset>
          {source === "file" ? (
            file ? (
              <>
                <span className="flabel" id="version-file-label">
                  File
                </span>
                <div
                  className={error ? "file chosen bad" : "file chosen"}
                  role="group"
                  aria-labelledby="version-file-label"
                >
                  <div>
                    <strong>{file.name}</strong>
                    <span>{sizeLabel(file.size)}</span>
                  </div>
                  <button
                    type="button"
                    className={small}
                    disabled={busy}
                    onClick={() => {
                      setFile(null);
                      setError(null);
                    }}
                  >
                    Choose a different file
                  </button>
                </div>
              </>
            ) : (
              <>
                <label className="lbl" htmlFor="version-file">
                  File
                </label>
                <input
                  id="version-file"
                  ref={picker}
                  type="file"
                  disabled={busy}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={described}
                  onChange={(event) => {
                    setFile(event.target.files?.[0] ?? null);
                    setError(null);
                    setFailure(null);
                  }}
                />
              </>
            )
          ) : (
            <>
              <label className="lbl" htmlFor="version-link">
                Link
              </label>
              <input
                id="version-link"
                type="url"
                placeholder="https://"
                value={url}
                readOnly={busy}
                aria-invalid={error ? true : undefined}
                aria-describedby={described}
                onChange={(event) => {
                  setUrl(event.target.value);
                  setError(null);
                  setFailure(null);
                }}
              />
            </>
          )}
          <p className="hint">
            {source === "file"
              ? FILE_HINT
              : "Starts with http:// or https://. We do not open or preview it."}
          </p>
          {problem}
          {failure && (
            <div className="alert alert-danger" role="alert">
              <strong>Version {number} was not added.</strong>{" "}
              {failure.text}
            </div>
          )}
          <div className="dfoot">
            <button
              type="button"
              className="btn btn-secondary"
              data-autofocus
              disabled={busy}
              onClick={close}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy && <span className="spinner" aria-hidden="true" />}
              {busy ? "Adding..." : "Add version"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/** What is left after a failed attempt, once "Version N was not added." is said. */
function failureText(previous: number | null) {
  return previous === null
    ? "Please try again."
    : `Version ${previous} is still the current version. Please try again.`;
}

/** The panel when the versions could not be read; the rest of the page shows. */
export function DeliverableFailed() {
  const router = useRouter();
  return (
    <section className="panel" aria-label="Deliverable">
      <h2>Deliverable</h2>
      <div className="alert alert-danger" role="alert">
        <strong>We could not load the versions.</strong> Please try again.
      </div>
      <div className="actions">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => router.refresh()}
        >
          Try again
        </button>
      </div>
    </section>
  );
}
