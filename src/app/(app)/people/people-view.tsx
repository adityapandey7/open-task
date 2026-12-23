"use client";

// The People list (S11 mockup). The server enforces every rule shown here.
import { useEffect, useState, type ReactNode } from "react";
import { ROLE_LABELS } from "@/server/policy/areas";
import { useLostFocus } from "../_components/use-lost-focus";
import { resend } from "./actions";
import { DetailsDialog } from "./details-dialog";
import {
  alreadyJoined,
  CancelDialog,
  DeactivateDialog,
  InviteDialog,
  NOT_SENT,
  ReactivateDialog,
  RoleDialog,
} from "./dialogs";
import type { Notice } from "./notice";
import type { InvitationRow, PersonRow } from "./rows";
import { useAction } from "./use-action";

type Open =
  | { kind: "invite" }
  | { kind: "cancel"; invitation: InvitationRow }
  | { kind: "details" | "role" | "deactivate" | "reactivate"; person: PersonRow };

const SOLE_ADMIN =
  "You are the only Admin. Make someone else an Admin before changing your role or deactivating your account.";

function List({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: ReactNode;
}) {
  if (count === 0) return null;
  return (
    <section className="plist">
      <h2>
        {title} <span className="count">{count}</span>
      </h2>
      <ul>{children}</ul>
    </section>
  );
}

/** An action on one person. Blocked ones stay focusable, to read out why. */
function RowButton({
  label,
  who,
  blockedBy,
  busy,
  onClick,
}: {
  label: string;
  who: string;
  blockedBy?: string;
  busy?: boolean;
  onClick: () => void;
}) {
  const disabled = busy || blockedBy !== undefined;
  return (
    <button
      className="btn btn-secondary btn-small"
      type="button"
      aria-label={`${label}: ${who}`}
      aria-busy={busy || undefined}
      aria-disabled={disabled || undefined}
      aria-describedby={blockedBy}
      onClick={disabled ? undefined : onClick}
    >
      {label}
    </button>
  );
}

export function PeopleView({
  viewer,
  invitations,
  active,
  deactivated,
  children,
}: {
  viewer: string;
  invitations: InvitationRow[];
  active: PersonRow[];
  deactivated: PersonRow[];
  /** The page's title, rendered by the server. */
  children: ReactNode;
}) {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [resending, setResending] = useState<string | null>(null);
  const { run } = useAction();
  // A person or an invitation may leave its list with the button just used.
  const remember = useLostFocus();

  // This page is kept while another is shown; come back to it clean.
  useEffect(
    () => () => {
      setNotice(null);
      setOpen(null);
    },
    [],
  );

  const show = (next: Open) => {
    remember();
    setNotice(null);
    setOpen(next);
  };
  const dialog = {
    viewer,
    onNotice: setNotice,
    onClose: () => setOpen(null),
  };
  const soleAdmin = active.filter((p) => p.role === "ADMIN").length === 1;

  function resendTo({ id, email }: InvitationRow) {
    if (resending) return;
    remember();
    setNotice(null);
    setResending(id);
    const failed = () => {
      setResending(null);
      setNotice({
        tone: "danger",
        title: "We could not resend the invitation.",
        text: "Please try again.",
      });
    };
    void run(
      () => resend(viewer, id),
      (result) => {
        setResending(null);
        if (result.status === "sent") {
          setNotice({
            tone: "info",
            title: `New invitation sent to ${result.email}.`,
            text: "Earlier links no longer work.",
          });
        } else if (result.status === "not-sent") {
          setNotice(NOT_SENT);
        } else if (result.status === "joined") {
          setNotice(alreadyJoined(result.name));
        } else {
          setNotice({
            tone: "danger",
            title: `The invitation to ${email} was cancelled.`,
            text: "No email was sent. Use Invite someone to send a new one.",
          });
        }
      },
      failed,
    );
  }

  return (
    <>
      {notice && (
        <div
          className={`alert alert-${notice.tone}`}
          role={notice.tone === "danger" ? "alert" : "status"}
        >
          <strong>{notice.title}</strong>
          {notice.text && ` ${notice.text}`}
        </div>
      )}
      <div className="phead">
        {children}
        <button
          className="btn btn-primary"
          type="button"
          onClick={() => show({ kind: "invite" })}
        >
          Invite someone
        </button>
      </div>

      <List title="Invitations" count={invitations.length}>
        {invitations.map((invitation) => (
          <li className="person" key={invitation.id}>
            <div className="pid">
              <strong>{invitation.email}</strong>
              <span>{invitation.when}</span>
              {invitation.emailFailed && (
                <span className="flag">Email not sent</span>
              )}
            </div>
            <div className="prole">
              <span className="badge">{ROLE_LABELS[invitation.role]}</span>
            </div>
            <div className="pact">
              <RowButton
                label={resending === invitation.id ? "Sending..." : "Resend"}
                who={invitation.email}
                busy={resending === invitation.id}
                onClick={() => resendTo(invitation)}
              />
              <RowButton
                label="Cancel invite"
                who={invitation.email}
                onClick={() => show({ kind: "cancel", invitation })}
              />
            </div>
          </li>
        ))}
      </List>

      <List title="Active" count={active.length}>
        {active.map((person) => {
          const self = person.id === viewer;
          const why =
            soleAdmin && person.role === "ADMIN"
              ? `why-${person.id}`
              : undefined;
          return (
            <li className="person" key={person.id}>
              <div className="pid">
                <strong>
                  {person.name}
                  {self && <span className="you"> (you)</span>}
                </strong>
                <span>{person.email}</span>
                {person.pending && (
                  <span className="warnline">
                    Waiting for {person.pending.email} to be confirmed
                  </span>
                )}
              </div>
              <div className="prole">
                <span className="badge">{ROLE_LABELS[person.role]}</span>
              </div>
              <div className="pact">
                <RowButton
                  label="Edit details"
                  who={person.name}
                  onClick={() => show({ kind: "details", person })}
                />
                <RowButton
                  label="Change role"
                  who={person.name}
                  blockedBy={why}
                  onClick={() => show({ kind: "role", person })}
                />
                <RowButton
                  label="Deactivate"
                  who={person.name}
                  blockedBy={why}
                  onClick={() => show({ kind: "deactivate", person })}
                />
              </div>
              {why && (
                <p className="why" id={why}>
                  {SOLE_ADMIN}
                </p>
              )}
            </li>
          );
        })}
      </List>

      <List title="Deactivated" count={deactivated.length}>
        {deactivated.map((person) => (
          <li className="person" key={person.id}>
            <div className="pid">
              <strong>{person.name}</strong>
              <span>{person.erased ? "Personal data erased" : person.email}</span>
              <span>Deactivated {person.deactivated}</span>
            </div>
            <div className="prole">
              <span className="badge">{ROLE_LABELS[person.role]}</span>
            </div>
            <div className="pact">
              {!person.erased && (
                <RowButton
                  label="Reactivate"
                  who={person.name}
                  onClick={() => show({ kind: "reactivate", person })}
                />
              )}
            </div>
          </li>
        ))}
      </List>

      {invitations.length + deactivated.length === 0 && active.length === 1 && (
        <div className="empty">
          <h2>It is just you so far</h2>
          <p>Invite your team and any guests who help with tasks.</p>
        </div>
      )}

      {open?.kind === "invite" && <InviteDialog {...dialog} />}
      {open?.kind === "cancel" && (
        <CancelDialog {...dialog} invitation={open.invitation} />
      )}
      {open?.kind === "details" && (
        <DetailsDialog {...dialog} person={open.person} />
      )}
      {open?.kind === "role" && <RoleDialog {...dialog} person={open.person} />}
      {open?.kind === "deactivate" && (
        <DeactivateDialog {...dialog} person={open.person} />
      )}
      {open?.kind === "reactivate" && (
        <ReactivateDialog {...dialog} person={open.person} />
      )}
    </>
  );
}
