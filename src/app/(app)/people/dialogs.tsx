"use client";

// The dialogs of the People page (S11 mockup).
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  INVITE_ROLES,
  inviteEmailError,
  TEAM_ROLES,
  withArticle,
  type InviteRole,
  type TeamRole,
} from "@/lib/invite";
import { ROLE_LABELS } from "@/server/policy/areas";
import { Busy } from "../../_components/ui";
import { cancel, deactivate, invite, reactivate, setRole } from "./actions";
import { Modal } from "./modal";
import type { Notice } from "./notice";
import { RoleChoices } from "./role-choices";
import type { InvitationRow, PersonRow } from "./rows";
import { loadAfresh, useAction } from "./use-action";

interface DialogProps {
  /** The membership of the Admin looking at the page. */
  viewer: string;
  onNotice: (notice: Notice) => void;
  onClose: () => void;
}

const firstName = (name: string) => name.split(/\s+/)[0];

export function Alert({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="alert alert-danger" role="alert">
      <strong>{title}</strong> {children}
    </div>
  );
}

const LastAdmin = () => (
  <Alert title="Nothing changed.">
    The workspace needs at least one Admin, and you are now the only one.
  </Alert>
);

/** They were erased while the dialog was open (S104). */
const Gone = ({ name }: { name: string }) => (
  <Alert title="Nothing changed.">{name} is no longer in this workspace.</Alert>
);

/** What is left of a dialog once its deed cannot be done: why, and Close. */
export function Blocked({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Modal key="blocked" title={title} busy={false} onClose={onClose}>
      {(close) => (
        <>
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

export function InviteDialog({ viewer, onNotice, onClose }: DialogProps) {
  const { busy, run } = useAction();
  const [email, setEmail] = useState("");
  const [role, setChosen] = useState<InviteRole>("MEMBER");
  const [error, setError] = useState<{ field: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (error) field.current?.focus();
  }, [error]);

  function submit(event: FormEvent, close: () => void) {
    event.preventDefault();
    const invalid = inviteEmailError(email);
    setFailed(false);
    setError(invalid ? { field: invalid } : null);
    if (invalid) return;
    void run(
      () => invite(viewer, email, role),
      (result) => {
        if (result.status === "invalid") {
          return setError({ field: result.error });
        }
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
      () => setFailed(true),
    );
  }

  return (
    <Modal title="Invite someone" busy={busy} onClose={onClose}>
      {(close) => (
        <form noValidate onSubmit={(event) => submit(event, close)}>
          {failed && !busy && (
            <Alert title="We could not create the invitation.">
              Please try again.
            </Alert>
          )}
          <p>We will email them a link to join. No password needed.</p>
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
              {error.field}
            </p>
          )}
          <RoleChoices
            roles={INVITE_ROLES}
            value={role}
            disabled={busy}
            onChange={setChosen}
          />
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
              {busy ? <Busy>Sending invitation...</Busy> : "Send invitation"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export const NOT_SENT: Notice = {
  tone: "danger",
  title: "The invitation was saved, but the email was not sent.",
  text: "Use Resend to try again.",
};

export const alreadyJoined = (name: string): Notice => ({
  tone: "danger",
  title: `${name} has already joined.`,
  text: "Deactivate them if they should not have access.",
});

/** A question with a safe choice, which has the focus, and the deed. */
export function Confirm({
  title,
  busy,
  onClose,
  keep = "Cancel",
  action,
  working,
  danger = false,
  onConfirm,
  children,
}: {
  title: string;
  busy: boolean;
  onClose: () => void;
  keep?: string;
  action: string;
  working: string;
  danger?: boolean;
  onConfirm: (close: () => void) => void;
  children: ReactNode;
}) {
  return (
    <Modal title={title} busy={busy} onClose={onClose}>
      {(close) => (
        <>
          {children}
          <div className="dfoot">
            <button
              className="btn btn-secondary"
              type="button"
              data-autofocus
              disabled={busy}
              onClick={close}
            >
              {keep}
            </button>
            <button
              className={danger ? "btn btn-danger" : "btn btn-primary"}
              type="button"
              disabled={busy}
              onClick={() => onConfirm(close)}
            >
              {busy ? <Busy>{working}</Busy> : action}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

export function CancelDialog({
  invitation,
  viewer,
  onNotice,
  onClose,
}: DialogProps & { invitation: InvitationRow }) {
  const { busy, run } = useAction();
  const [failed, setFailed] = useState(false);
  return (
    <Confirm
      title="Cancel this invitation?"
      busy={busy}
      onClose={onClose}
      keep="Keep it"
      action="Cancel invitation"
      working="Cancelling..."
      danger
      onConfirm={(close) => {
        setFailed(false);
        void run(
          () => cancel(viewer, invitation.id),
          (result) => {
            close();
            onNotice(
              result.status === "joined"
                ? alreadyJoined(result.name)
                : { tone: "info", title: "Invitation cancelled." },
            );
          },
          () => setFailed(true),
        );
      }}
    >
      {failed && !busy && (
        <Alert title="We could not cancel the invitation.">
          Please try again.
        </Alert>
      )}
      <p>
        The link sent to <strong>{invitation.email}</strong> will stop working.
      </p>
    </Confirm>
  );
}

export function RoleDialog({
  person,
  viewer,
  onNotice,
  onClose,
}: DialogProps & { person: PersonRow }) {
  const { busy, run } = useAction();
  const current = person.role as TeamRole;
  const [role, setChosen] = useState<TeamRole>(current);
  const [problem, setProblem] = useState<
    "failed" | "last-admin" | "deactivated" | "gone" | null
  >(null);
  const self = person.id === viewer;
  const title = `Change role for ${person.name}`;

  function save(event: FormEvent, close: () => void) {
    event.preventDefault();
    if (role === current) return close();
    setProblem(null);
    void run(
      () => setRole(viewer, person.id, role),
      (result) => {
        if (result.status === "not-found") return setProblem("gone");
        if (result.status !== "ok") return setProblem(result.status);
        // Their own navigation has changed with their role.
        if (self && role !== "ADMIN") return loadAfresh("/home");
        close();
        onNotice({
          tone: "info",
          title: `${person.name} is now ${withArticle(ROLE_LABELS[role])}.`,
        });
      },
      () => setProblem("failed"),
    );
  }

  if (problem === "deactivated" || problem === "gone") {
    return (
      <Blocked title={title} onClose={onClose}>
        {problem === "gone" ? (
          <Gone name={person.name} />
        ) : (
          <Alert title="Nothing changed.">
            {person.name} was deactivated while this was open. Reactivate them
            first, then change their role.
          </Alert>
        )}
      </Blocked>
    );
  }

  return (
    <Modal title={title} busy={busy} onClose={onClose}>
      {(close) => (
        <form onSubmit={(event) => save(event, close)}>
          {problem === "failed" && !busy && (
            <Alert title="We could not change the role.">
              Nothing changed. Please try again.
            </Alert>
          )}
          {problem === "last-admin" && <LastAdmin />}
          <p>
            Current role: <strong>{ROLE_LABELS[current]}</strong>. The change
            applies from the next click.
          </p>
          <RoleChoices
            roles={TEAM_ROLES}
            value={role}
            disabled={busy}
            onChange={setChosen}
          />
          {self && role !== "ADMIN" && problem !== "last-admin" && (
            <div className="alert alert-warning" role="status">
              <strong>This is your own account.</strong> You will lose access to
              People and Settings. Only another Admin can give it back.
            </div>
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
              {busy ? <Busy>Saving...</Busy> : "Save role"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export function DeactivateDialog({
  person,
  viewer,
  onNotice,
  onClose,
}: DialogProps & { person: PersonRow }) {
  const { busy, run } = useAction();
  const [problem, setProblem] = useState<
    "failed" | "last-admin" | "gone" | null
  >(null);
  const self = person.id === viewer;

  if (problem === "last-admin") {
    return (
      <Blocked title="Deactivate your account?" onClose={onClose}>
        <LastAdmin />
      </Blocked>
    );
  }
  if (problem === "gone") {
    return (
      <Blocked title={`Deactivate ${person.name}?`} onClose={onClose}>
        <Gone name={person.name} />
      </Blocked>
    );
  }

  return (
    <Confirm
      title={
        self ? "Deactivate your own account?" : `Deactivate ${person.name}?`
      }
      busy={busy}
      onClose={onClose}
      action={self ? "Deactivate my account" : "Deactivate"}
      working="Deactivating..."
      danger
      onConfirm={(close) => {
        setProblem(null);
        void run(
          () => deactivate(viewer, person.id),
          (result) => {
            if (result.status === "last-admin") {
              return setProblem("last-admin");
            }
            if (result.status !== "ok") return setProblem("gone");
            if (self) return loadAfresh("/sign-in?notice=signed-out");
            close();
            onNotice({
              tone: "info",
              title: `${person.name} is deactivated.`,
              text: "They have been signed out.",
            });
          },
          () => setProblem("failed"),
        );
      }}
    >
      {problem === "failed" && !busy && (
        <Alert title={`We could not deactivate ${firstName(person.name)}.`}>
          They still have access. Please try again.
        </Alert>
      )}
      <p>
        {self
          ? "You will be signed out now and cannot sign in again unless another Admin reactivates you."
          : "They are signed out and can no longer open this workspace or sign in. Their history stays. You can reactivate them later."}
      </p>
    </Confirm>
  );
}

export function ReactivateDialog({
  person,
  viewer,
  onNotice,
  onClose,
}: DialogProps & { person: PersonRow }) {
  const { busy, run } = useAction();
  const [failed, setFailed] = useState(false);
  const [gone, setGone] = useState(false);
  const title = `Reactivate ${person.name}?`;
  if (gone) {
    return (
      <Blocked title={title} onClose={onClose}>
        <Gone name={person.name} />
      </Blocked>
    );
  }
  return (
    <Confirm
      title={title}
      busy={busy}
      onClose={onClose}
      action="Reactivate"
      working="Reactivating..."
      onConfirm={(close) => {
        setFailed(false);
        void run(
          () => reactivate(viewer, person.id),
          (result) => {
            if (result.status !== "ok") return setGone(true);
            close();
            onNotice({
              tone: "info",
              title: `${person.name} can sign in again.`,
            });
          },
          () => setFailed(true),
        );
      }}
    >
      {failed && !busy && (
        <Alert title={`We could not reactivate ${firstName(person.name)}.`}>
          Please try again.
        </Alert>
      )}
      <p>
        They will be able to sign in again as{" "}
        {person.role === "ADMIN" ? "an " : "a "}
        <strong>{ROLE_LABELS[person.role]}</strong>.
      </p>
    </Confirm>
  );
}
