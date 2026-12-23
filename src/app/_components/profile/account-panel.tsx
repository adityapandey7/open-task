"use client";

// "Your account" in My profile, staff and portal (E11 S142 mockup states 1 to 6):
// the person's name and email address, each with Change. A new name is saved at
// once; a new address waits until the link sent to it is opened.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Modal } from "@/app/(app)/people/modal";
import { useAction } from "@/app/(app)/people/use-action";
import { Busy } from "@/app/_components/ui";
import { checkNewAddress, SAME_ADDRESS } from "@/lib/email-change";
import { checkPersonName } from "@/lib/sign-up";
import { changeOwnEmail, keepOwnEmail, resendOwnEmail, saveOwnName } from "./actions";
import { PendingEmailBox } from "./pending-email";
import type { PendingView } from "./view";

/** One row of "Your account" that is only shown. */
export type AccountRow = [label: string, value: string];

interface Notice {
  tone: "info" | "danger";
  title: string;
  text?: string;
}

const FAILED: Notice = {
  tone: "danger",
  title: "That did not work.",
  text: "Nothing changed. Please try again.",
};

const notSent = (email: string): Notice => ({
  tone: "danger",
  title: `The email to ${email} was not sent.`,
  text: "Use Send again to try once more.",
});

interface DialogProps {
  screen: string;
  onNotice: (notice: Notice | null) => void;
  onClose: () => void;
}

function NameDialog({ screen, name, onNotice, onClose }: DialogProps & { name: string }) {
  const { busy, run } = useAction();
  const [typed, setTyped] = useState(name);
  const [error, setError] = useState<{ text: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (error) field.current?.focus();
  }, [error]);

  function save(event: FormEvent, close: () => void) {
    event.preventDefault();
    setFailed(false);
    const check = checkPersonName(typed);
    if (check.status === "invalid") return setError({ text: check.error });
    setError(null);
    void run(
      () => saveOwnName(screen, typed),
      (result) => {
        if (result.status === "invalid") return setError({ text: result.error });
        if (result.status !== "ok") return setFailed(true);
        close();
        onNotice({ tone: "info", title: "Your name is saved." });
      },
      () => setFailed(true),
    );
  }

  return (
    <Modal title="Change your name" busy={busy} onClose={onClose}>
      {(close) => (
        <form noValidate onSubmit={(event) => save(event, close)}>
          {failed && !busy && (
            <div className="alert alert-danger" role="alert">
              <strong>We could not save your name.</strong> Nothing changed. Please
              try again.
            </div>
          )}
          <p>Everyone who works with you here sees this name.</p>
          <label htmlFor="own-name">Your name</label>
          <input
            ref={field}
            id="own-name"
            autoComplete="name"
            data-autofocus
            value={typed}
            readOnly={busy}
            onChange={(event) => setTyped(event.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "own-name-error" : undefined}
          />
          {error && (
            <p className="error-text" id="own-name-error" role="alert">
              {error.text}
            </p>
          )}
          <div className="dfoot">
            <button className="btn btn-secondary" type="button" disabled={busy} onClick={close}>
              Cancel
            </button>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? <Busy>Saving...</Busy> : "Save name"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function EmailDialog({ screen, email, onNotice, onClose }: DialogProps & { email: string }) {
  const { busy, run } = useAction();
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<{ text: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (error) field.current?.focus();
  }, [error]);

  function send(event: FormEvent, close: () => void) {
    event.preventDefault();
    setFailed(false);
    const check = checkNewAddress(typed);
    if (check.status === "invalid") return setError({ text: check.error });
    if (check.email === email) return setError({ text: SAME_ADDRESS });
    setError(null);
    void run(
      () => changeOwnEmail(screen, typed),
      (result) => {
        if (result.status === "invalid") return setError({ text: result.error });
        if (!("email" in result)) return setFailed(true);
        close();
        // When it went, the box that waits says so.
        onNotice(result.status === "sent" ? null : notSent(result.email));
      },
      () => setFailed(true),
    );
  }

  return (
    <Modal title="Change your email address" busy={busy} onClose={onClose}>
      {(close) => (
        <form noValidate onSubmit={(event) => send(event, close)}>
          {failed && !busy && (
            <div className="alert alert-danger" role="alert">
              <strong>We could not change your address.</strong> Nothing changed.
              Please try again.
            </div>
          )}
          <p>
            You sign in with <strong>{email}</strong>.
          </p>
          <label htmlFor="own-email">New email address</label>
          <input
            ref={field}
            id="own-email"
            type="email"
            autoComplete="email"
            data-autofocus
            value={typed}
            readOnly={busy}
            onChange={(event) => setTyped(event.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "own-email-error own-email-hint" : "own-email-hint"}
          />
          {error && (
            <p className="error-text" id="own-email-error" role="alert">
              {error.text}
            </p>
          )}
          <p className="hint" id="own-email-hint">
            We send a link to the new address. Nothing changes until you open it.
            After that you are signed out everywhere and sign in with the new
            address.
          </p>
          <div className="dfoot">
            <button className="btn btn-secondary" type="button" disabled={busy} onClick={close}>
              Cancel
            </button>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? <Busy>Sending the link...</Busy> : "Send the link"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export function AccountPanel({
  screen,
  name,
  email,
  rows,
  pending,
}: {
  /** The membership the page was rendered for. */
  screen: string;
  /** Null until they have one. */
  name: string | null;
  email: string;
  /** What only others can change: workspace and role, or the company. */
  rows: AccountRow[];
  pending: PendingView | null;
}) {
  const { busy, run } = useAction();
  const [open, setOpen] = useState<"name" | "email" | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const changeEmail = useRef<HTMLButtonElement>(null);

  // This page is kept while another is shown; come back to it clean.
  useEffect(
    () => () => {
      setNotice(null);
      setOpen(null);
    },
    [],
  );

  const show = (next: "name" | "email") => {
    setNotice(null);
    setOpen(next);
  };

  function again() {
    setNotice(null);
    void run(
      () => resendOwnEmail(screen),
      (result) => {
        if (result.status === "invalid") {
          setNotice({ tone: "danger", title: "No email was sent.", text: result.error });
        } else if (result.status === "sent") {
          setNotice({
            tone: "info",
            title: `A new link is on its way to ${result.email}.`,
            text: "Earlier links no longer work.",
          });
        } else if (result.status === "not-sent") {
          setNotice(notSent(result.email));
        } else if (result.status === "gone") {
          setNotice({ tone: "danger", title: "No new address is waiting any more." });
        } else {
          setNotice(FAILED);
        }
      },
      () => setNotice(FAILED),
    );
  }

  function keep() {
    setNotice(null);
    void run(
      () => keepOwnEmail(screen),
      (result) => {
        if (result.status !== "ok") return setNotice(FAILED);
        setNotice({
          tone: "info",
          title: `Your email address stays ${result.email}.`,
          text: "The link no longer works.",
        });
        // The button that was pressed goes with its box.
        changeEmail.current?.focus();
      },
      () => setNotice(FAILED),
    );
  }

  return (
    <section className="pfpanel" aria-labelledby="pf-account">
      <h2 id="pf-account">Your account</h2>
      {notice && (
        <div
          className={`alert alert-${notice.tone} pfnote`}
          role={notice.tone === "danger" ? "alert" : "status"}
        >
          <strong>{notice.title}</strong>
          {notice.text && ` ${notice.text}`}
        </div>
      )}
      <dl className="pfacct pfown">
        <div>
          <dt>Name</dt>
          <dd>{name ?? "Not set"}</dd>
          <dd className="act">
            <button
              className="btn btn-secondary btn-small"
              type="button"
              aria-label="Change name"
              onClick={() => show("name")}
            >
              Change
            </button>
          </dd>
        </div>
        <div>
          <dt>Email</dt>
          <dd>{email}</dd>
          <dd className="act">
            <button
              ref={changeEmail}
              className="btn btn-secondary btn-small"
              type="button"
              aria-label="Change email address"
              onClick={() => show("email")}
            >
              Change
            </button>
          </dd>
        </div>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {pending && (
        <PendingEmailBox pending={pending} own busy={busy} onAgain={again} onKeep={keep} />
      )}
      {open === "name" && (
        <NameDialog
          screen={screen}
          name={name ?? ""}
          onNotice={setNotice}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "email" && (
        <EmailDialog
          screen={screen}
          email={email}
          onNotice={setNotice}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}
