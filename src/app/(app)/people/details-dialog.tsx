"use client";

// Edit details on the People page (E11 S142 mockup states 11 and 12): an Admin
// corrects a team member's name or email address. A new address counts once the
// person opens the link sent to it.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { PendingEmailBox } from "../../_components/profile/pending-email";
import { Busy } from "../../_components/ui";
import { keepAddress, resendAddressLink, saveDetails } from "./actions";
import { Alert, Blocked } from "./dialogs";
import { Modal } from "./modal";
import type { Notice } from "./notice";
import type { PersonRow } from "./rows";
import { useAction } from "./use-action";

type Problem = "failed" | "deactivated" | "gone" | null;
interface FieldError {
  field: "name" | "email";
  text: string;
}

export function DetailsDialog({
  person,
  viewer,
  onNotice,
  onClose,
}: {
  person: PersonRow;
  /** The membership of the Admin looking at the page. */
  viewer: string;
  onNotice: (notice: Notice) => void;
  onClose: () => void;
}) {
  const { busy, run } = useAction();
  // Someone without a name is listed by their address, which is not their name.
  const [name, setName] = useState(person.name === person.email ? "" : person.name);
  const [email, setEmail] = useState(person.email);
  const [error, setError] = useState<FieldError | null>(null);
  const [problem, setProblem] = useState<Problem>(null);
  const [saving, setSaving] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  const emailField = useRef<HTMLInputElement>(null);
  const self = person.id === viewer;
  const title = self ? "Edit your details" : `Edit details of ${person.name}`;

  useEffect(() => {
    if (error) (error.field === "name" ? nameField : emailField).current?.focus();
  }, [error]);

  const signsIn = (who: string) =>
    self
      ? "You sign in with the old address until you open it."
      : `${who} signs in with the old address until they open it.`;
  const linkNotice = (link: { status: "sent" | "not-sent"; email: string }, who: string): Notice =>
    link.status === "sent"
      ? { tone: "info", title: `We sent a link to ${link.email}.`, text: signsIn(who) }
      : {
          tone: "danger",
          title: `The email to ${link.email} was not sent.`,
          text: "Open Edit details and use Send again to try once more.",
        };

  /** Refusals every step here can meet. True when it was one. */
  function refused(status: string) {
    if (status === "not-found") setProblem("gone");
    else if (status === "deactivated") setProblem("deactivated");
    else return false;
    return true;
  }

  function start() {
    setProblem(null);
    setError(null);
  }

  function save(event: FormEvent, close: () => void) {
    event.preventDefault();
    start();
    setSaving(true);
    void run(
      () => saveDetails(viewer, person.id, name, email, person.email),
      (result) => {
        setSaving(false);
        if (result.status === "invalid") {
          return setError({ field: result.field, text: result.error });
        }
        if (refused(result.status) || result.status !== "ok") return;
        close();
        onNotice(
          result.link
            ? linkNotice(result.link, result.name)
            : { tone: "info", title: `The details of ${result.name} are saved.` },
        );
      },
      () => {
        setSaving(false);
        setProblem("failed");
      },
    );
  }

  function again(close: () => void) {
    start();
    void run(
      () => resendAddressLink(viewer, person.id),
      (result) => {
        if (refused(result.status)) return;
        close();
        if (result.status === "invalid") {
          onNotice({ tone: "danger", title: "No email was sent.", text: result.error });
        } else if ("email" in result) {
          onNotice(linkNotice(result, person.name));
        } else {
          onNotice({ tone: "danger", title: "No new address is waiting any more." });
        }
      },
      () => setProblem("failed"),
    );
  }

  function keep(close: () => void) {
    start();
    void run(
      () => keepAddress(viewer, person.id),
      (result) => {
        if (refused(result.status) || result.status !== "ok") return;
        close();
        onNotice({
          tone: "info",
          title: `The address stays ${result.email}.`,
          text: "The link no longer works.",
        });
      },
      () => setProblem("failed"),
    );
  }

  if (problem === "deactivated" || problem === "gone") {
    return (
      <Blocked title={title} onClose={onClose}>
        <Alert title="Nothing changed.">
          {problem === "gone"
            ? `${person.name} is no longer in this workspace.`
            : `${person.name} was deactivated while this was open. Reactivate them first, then change their details.`}
        </Alert>
      </Blocked>
    );
  }

  const errorOf = (field: FieldError["field"]) => (error?.field === field ? error.text : null);
  return (
    <Modal title={title} busy={busy} onClose={onClose}>
      {(close) => (
        <form noValidate onSubmit={(event) => save(event, close)}>
          {problem === "failed" && !busy && (
            <Alert title="We could not save the details.">
              Nothing changed. Please try again.
            </Alert>
          )}
          {person.pending && (
            <PendingEmailBox
              pending={person.pending}
              own={false}
              busy={busy}
              onAgain={() => again(close)}
              onKeep={() => keep(close)}
            />
          )}
          <label htmlFor="details-name">Name</label>
          <input
            ref={nameField}
            id="details-name"
            autoComplete="off"
            data-autofocus
            value={name}
            readOnly={busy}
            onChange={(event) => setName(event.target.value)}
            aria-invalid={errorOf("name") ? true : undefined}
            aria-describedby={errorOf("name") ? "details-name-error" : undefined}
          />
          {errorOf("name") && (
            <p className="error-text" id="details-name-error" role="alert">
              {errorOf("name")}
            </p>
          )}
          <label htmlFor="details-email">Email address</label>
          <input
            ref={emailField}
            id="details-email"
            type="email"
            autoComplete="off"
            value={email}
            readOnly={busy}
            onChange={(event) => setEmail(event.target.value)}
            aria-invalid={errorOf("email") ? true : undefined}
            aria-describedby={
              errorOf("email") ? "details-email-error details-email-hint" : "details-email-hint"
            }
          />
          {errorOf("email") && (
            <p className="error-text" id="details-email-error" role="alert">
              {errorOf("email")}
            </p>
          )}
          <p className="hint" id="details-email-hint">
            A new address works only after {self ? "you" : "they"} open the link we
            send to it. We also tell the old address.
          </p>
          <div className="dfoot">
            <button className="btn btn-secondary" type="button" disabled={busy} onClick={close}>
              Cancel
            </button>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy && saving ? <Busy>Saving...</Busy> : "Save"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
