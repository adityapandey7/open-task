"use client";

// The dialogs of the Client users section (S30 mockup). The server enforces
// every rule shown here.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { inviteEmailError } from "@/lib/invite";
import { Busy } from "../../../_components/ui";
import { Alert, Confirm } from "../../people/dialogs";
import { Modal } from "../../people/modal";
import type { Notice } from "../../people/notice";
import { useAction } from "../../people/use-action";
import {
  deactivateClientUser,
  inviteClientUser,
  reactivateClientUser,
} from "./client-users-actions";

interface DialogProps {
  /** The membership of the person looking at the page. */
  viewer: string;
  client: { id: string; name: string };
  onNotice: (notice: Notice) => void;
  onClose: () => void;
}

export const NOT_SENT: Notice = {
  tone: "danger",
  title: "The invitation was saved but the email was not sent.",
  text: "Use Resend to try again.",
};

const reloadWhenClosed = () => window.location.reload();

const INVITE_INTRO = "We will email them a link to join. No password needed.";

export function InviteDialog({ viewer, client, onNotice, onClose }: DialogProps) {
  const { busy, run } = useAction();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<"failed" | "denied" | null>(null);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (error) field.current?.focus();
  }, [error]);

  function submit(event: FormEvent, close: () => void) {
    event.preventDefault();
    const invalid = inviteEmailError(email);
    setProblem(null);
    setError(invalid);
    if (invalid) return;
    void run(
      () => inviteClientUser(viewer, client.id, email),
      (result) => {
        if (result.status === "denied") return setProblem("denied");
        if (result.status === "invalid") return setError(result.error);
        close();
        onNotice(
          result.status === "sent"
            ? {
                tone: "info",
                title: `Invitation sent to ${result.email}.`,
                text: "The link expires in 7 days.",
              }
            : NOT_SENT,
        );
      },
      () => setProblem("failed"),
    );
  }

  const intro = (
    <>
      <p>{INVITE_INTRO}</p>
      <p className="scope">They will see only {client.name}&apos;s shared work.</p>
    </>
  );

  if (problem === "denied") {
    // What they may do has changed, so the page is loaded again.
    return (
      <Modal
        key="denied"
        title="Invite client user"
        busy={false}
        onClose={reloadWhenClosed}
      >
        {(close) => (
          <>
            <Alert
              title={`You do not have permission to invite client users for ${client.name}.`}
            >
              Ask your workspace Admin.
            </Alert>
            {intro}
            <label htmlFor="invite-email">Email address</label>
            <input
              id="invite-email"
              type="email"
              placeholder="name@company.com"
              value={email}
              readOnly
            />
            <div className="dfoot">
              <button
                className="btn btn-secondary"
                type="button"
                data-autofocus
                onClick={close}
              >
                Close
              </button>
            </div>
          </>
        )}
      </Modal>
    );
  }

  return (
    <Modal title="Invite client user" busy={busy} onClose={onClose}>
      {(close) => (
        <form noValidate onSubmit={(event) => submit(event, close)}>
          {problem === "failed" && !busy && (
            <Alert title="We could not send the invitation.">
              Nothing was saved. Please try again.
            </Alert>
          )}
          {intro}
          <label htmlFor="invite-email">Email address</label>
          <input
            ref={field}
            id="invite-email"
            type="email"
            autoComplete="off"
            placeholder="name@company.com"
            data-autofocus
            value={email}
            readOnly={busy}
            onChange={(event) => setEmail(event.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "invite-email-error" : undefined}
          />
          {error && (
            <p className="error-text" id="invite-email-error" role="alert">
              {error}
            </p>
          )}
          <div className="dfoot">
            <button
              className="btn btn-secondary"
              type="button"
              disabled={busy}
              onClick={close}
            >
              Cancel
            </button>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? (
                <Busy>Sending...</Busy>
              ) : problem === "failed" ? (
                "Try again"
              ) : (
                "Send invitation"
              )}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function Denied({
  title,
  client,
  children,
}: {
  title: string;
  client: string;
  children: ReactNode;
}) {
  return (
    <Modal key="denied" title={title} busy={false} onClose={reloadWhenClosed}>
      {(close) => (
        <>
          <Alert
            title={`You do not have permission to change client users for ${client}.`}
          >
            Ask your workspace Admin.
          </Alert>
          {children}
          <div className="dfoot">
            <button
              className="btn btn-secondary"
              type="button"
              data-autofocus
              onClick={close}
            >
              Close
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

interface PersonProps extends DialogProps {
  person: { id: string; name: string; email: string };
}

function Who({ person, what }: { person: PersonProps["person"]; what: string }) {
  return (
    <p>
      <strong>{person.name}</strong> ({person.email}) {what}
    </p>
  );
}

const DEACTIVATE_NOTES = (client: string) => (
  <ul className="dlist">
    <li>They are signed out everywhere and cannot sign in.</li>
    <li>Everything they did stays on record.</li>
    <li>Other {client} users are not affected.</li>
    <li>You can reactivate them later.</li>
  </ul>
);

export function DeactivateDialog({
  person,
  viewer,
  client,
  onNotice,
  onClose,
}: PersonProps) {
  const { busy, run } = useAction();
  const [problem, setProblem] = useState<"failed" | "denied" | null>(null);
  const body = (
    <>
      <Who person={person} what="loses access at once." />
      {DEACTIVATE_NOTES(client.name)}
    </>
  );
  const title = `Deactivate ${person.name}?`;

  if (problem === "denied") {
    return (
      <Denied title={title} client={client.name}>
        {body}
      </Denied>
    );
  }
  return (
    <Confirm
      title={title}
      busy={busy}
      onClose={onClose}
      action={problem === "failed" ? "Try again" : "Deactivate"}
      working="Deactivating..."
      danger
      onConfirm={(close) => {
        setProblem(null);
        void run(
          () => deactivateClientUser(viewer, client.id, person.id),
          (result) => {
            if (result.status === "denied") return setProblem("denied");
            close();
            // Gone: someone else got there first, and the page now says so.
            if (result.status === "ok") {
              onNotice({
                tone: "info",
                title: `${person.name} is deactivated.`,
                text: `They no longer have access to ${client.name}'s shared work.`,
              });
            }
          },
          () => setProblem("failed"),
        );
      }}
    >
      {problem === "failed" && !busy && (
        <Alert title={`We could not deactivate ${person.name}.`}>
          Nothing changed. Please try again.
        </Alert>
      )}
      {body}
    </Confirm>
  );
}

export function ReactivateDialog({
  person,
  viewer,
  client,
  onNotice,
  onClose,
}: PersonProps) {
  const { busy, run } = useAction();
  const [problem, setProblem] = useState<"failed" | "denied" | null>(null);
  const body = (
    <>
      <Who person={person} what="gets access back at once." />
      <ul className="dlist">
        <li>
          They can sign in again with the usual sign-in link and see{" "}
          {client.name}&apos;s shared work.
        </li>
        <li>No email is sent. Tell them they can sign in.</li>
      </ul>
    </>
  );
  const title = `Reactivate ${person.name}?`;

  if (problem === "denied") {
    return (
      <Denied title={title} client={client.name}>
        {body}
      </Denied>
    );
  }
  return (
    <Confirm
      title={title}
      busy={busy}
      onClose={onClose}
      action={problem === "failed" ? "Try again" : "Reactivate"}
      working="Reactivating..."
      onConfirm={(close) => {
        setProblem(null);
        void run(
          () => reactivateClientUser(viewer, client.id, person.id),
          (result) => {
            if (result.status === "denied") return setProblem("denied");
            close();
            if (result.status === "ok") {
              onNotice({
                tone: "info",
                title: `${person.name} is active again.`,
                text: "They can sign in now.",
              });
            }
          },
          () => setProblem("failed"),
        );
      }}
    >
      {problem === "failed" && !busy && (
        <Alert title={`We could not reactivate ${person.name}.`}>
          Nothing changed. Please try again.
        </Alert>
      )}
      {body}
    </Confirm>
  );
}
