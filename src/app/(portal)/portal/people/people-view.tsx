"use client";

// People at the viewer's company, and the invitations they sent (S32 mockup).
// The server enforces every rule shown here; the page sends only an address or
// an invitation id.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { inviteEmailError } from "@/lib/invite";
import {
  CANCELLED_LINE,
  GONE_LINE,
  NOT_EMAILED,
  RESENT_LINE,
  SENT_LINE,
} from "@/lib/portal-people";
import { Alert } from "@/app/(app)/people/dialogs";
import { Modal } from "@/app/(app)/people/modal";
import type { Notice } from "@/app/(app)/people/notice";
import { useAction } from "@/app/(app)/people/use-action";
import { useDialog } from "@/app/(app)/clients/use-dialog";
import { Busy } from "@/app/_components/ui";
import { cancelInvitation, inviteColleague, resendInvitation } from "./actions";

export interface PersonView {
  name: string;
  you: boolean;
  /** "Joined Tue 3 Nov" */
  when: string;
}

export interface InvitationView {
  id: string;
  email: string;
  /** "Invited Mon 7 Dec. Expires Mon 14 Dec." */
  when: string;
  /** "Invitation expired Mon 7 Dec", when it has. */
  expired: string | null;
  emailFailed: boolean;
}

interface Context {
  /** The membership of the person looking at the page. */
  viewer: string;
  workspaceName: string;
  companyName: string;
}

/** What happened, above the lists. It takes focus, so that it is announced. */
function Banner({ notice }: { notice: Notice | null }) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (notice) element.current?.focus();
  }, [notice]);
  if (!notice) return null;
  return (
    <div
      ref={element}
      tabIndex={-1}
      className={`alert alert-${notice.tone} pbanner`}
      role={notice.tone === "danger" ? "alert" : "status"}
    >
      {notice.tone === "danger" ? (
        <>
          <strong>{notice.title}</strong>
          {notice.text && ` ${notice.text}`}
        </>
      ) : (
        notice.title
      )}
    </div>
  );
}

const reloadWhenClosed = () => window.location.reload();

function InviteDialog({
  viewer,
  workspaceName,
  companyName,
  onSent,
  onClose,
}: Context & {
  onSent: (email: string, notice: Notice) => void;
  onClose: () => void;
}) {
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
      () => inviteColleague(viewer, email),
      (result) => {
        if (result.status === "denied") return setProblem("denied");
        if (result.status === "invalid") return setError(result.error);
        close();
        onSent(
          result.email,
          result.status === "sent"
            ? { tone: "info", title: SENT_LINE(result.email) }
            : { tone: "danger", ...NOT_EMAILED(result.email) },
        );
      },
      () => setProblem("failed"),
    );
  }

  const intro = (
    <>
      <p>We will email them a link to join. No password needed.</p>
      <p className="pscope">
        They will join {companyName} as a client user and see the same shared
        work you do.
      </p>
    </>
  );

  if (problem === "denied") {
    // What they may do has changed, so the page is loaded again.
    return (
      <Modal
        key="denied"
        title="Invite a colleague"
        busy={false}
        onClose={reloadWhenClosed}
      >
        {(close) => (
          <>
            <Alert title="You cannot invite people right now.">
              Please contact {workspaceName}.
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
    <Modal title="Invite a colleague" busy={busy} onClose={onClose}>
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
              {busy ? <Busy>Sending...</Busy> : "Send invitation"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export function PeopleView({
  viewer,
  workspaceName,
  companyName,
  people,
  invitations,
}: Context & { people: PersonView[]; invitations: InvitationView[] }) {
  const { notice, open, show, onNotice, onClose } = useDialog<"invite">();
  const [busy, setBusy] = useState<{ id: string; what: "resend" | "cancel" } | null>(
    null,
  );
  const [rowMessage, setRowMessage] = useState<{ id: string; text: string } | null>(
    null,
  );
  // The address just invited or resent: its row is marked until the next action.
  const [just, setJust] = useState<string | null>(null);
  const { run } = useAction();

  function act(
    what: "resend" | "cancel",
    invitation: InvitationView,
  ) {
    if (busy) return;
    onNotice(null);
    setRowMessage(null);
    setJust(null);
    setBusy({ id: invitation.id, what });
    const failed = () => {
      setBusy(null);
      setRowMessage({
        id: invitation.id,
        text: `We could not ${what} this invitation. Nothing changed. Please try again.`,
      });
    };
    void run(
      async () =>
        what === "resend"
          ? await resendInvitation(viewer, invitation.id)
          : await cancelInvitation(viewer, invitation.id),
      (result) => {
        setBusy(null);
        if (result.status === "denied") {
          return onNotice({
            tone: "danger",
            title: "You cannot invite people right now.",
            text: `Please contact ${workspaceName}.`,
          });
        }
        if (result.status === "gone") {
          return onNotice({ tone: "info", title: GONE_LINE });
        }
        if (result.status === "cancelled") {
          return onNotice({
            tone: "info",
            title: CANCELLED_LINE(invitation.email),
          });
        }
        setJust(result.email);
        onNotice(
          result.status === "sent"
            ? { tone: "info", title: RESENT_LINE(result.email) }
            : { tone: "danger", ...NOT_EMAILED(result.email) },
        );
      },
      failed,
    );
  }

  return (
    <>
      <Banner notice={notice} />
      <section className="ppsect" aria-labelledby="team-h">
        <div className="pptop">
          <div>
            <h2 id="team-h">
              Your team <span className="count">{people.length}</span>
            </h2>
            <p className="hint">Names only. Email addresses are not shown.</p>
          </div>
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => show("invite")}
          >
            Invite a colleague
          </button>
        </div>
        <ul className="pplist">
          {people.map((person, index) => (
            <li key={index}>
              <div className="ppname">
                <strong>
                  {person.name}
                  {person.you && <span className="you"> (you)</span>}
                </strong>
                <span>{person.when}</span>
              </div>
            </li>
          ))}
        </ul>
        {people.length === 1 && invitations.length === 0 && (
          <p className="hint ppalone">
            You are the only person from {companyName} here so far. Invite a
            colleague so they can review work with you.
          </p>
        )}
      </section>
      {invitations.length > 0 && (
        <section className="ppsect" aria-labelledby="invites-h">
          <div className="pptop">
            <div>
              <h2 id="invites-h">
                Invitations you sent{" "}
                <span className="count">{invitations.length}</span>
              </h2>
              <p className="hint">
                Only you can see these. A link works for 7 days.
              </p>
            </div>
          </div>
          <ul className="pplist">
            {invitations.map((invitation) => {
              const mine = busy?.id === invitation.id;
              const resending = mine && busy?.what === "resend";
              const message =
                rowMessage?.id === invitation.id ? rowMessage.text : null;
              return (
                <li
                  key={invitation.id}
                  className={just === invitation.email ? "just" : undefined}
                >
                  <div className="ppname">
                    <strong>{invitation.email}</strong>
                    {invitation.emailFailed && (
                      <span className="errline">Email not sent</span>
                    )}
                    {invitation.expired && (
                      <span className="warnline">{invitation.expired}</span>
                    )}
                    <span>{invitation.when}</span>
                  </div>
                  <span className="badge">Invited</span>
                  <div className="ppacts">
                    <button
                      className="btn btn-secondary btn-small"
                      type="button"
                      disabled={mine}
                      aria-busy={resending || undefined}
                      aria-label={
                        resending
                          ? `Resending invitation to ${invitation.email}`
                          : `Resend invitation to ${invitation.email}`
                      }
                      onClick={() => act("resend", invitation)}
                    >
                      {resending ? (
                        <Busy>Resending...</Busy>
                      ) : (
                        "Resend"
                      )}
                    </button>
                    <button
                      className="btn btn-secondary btn-small"
                      type="button"
                      disabled={mine}
                      aria-label={`Cancel invitation to ${invitation.email}`}
                      onClick={() => act("cancel", invitation)}
                    >
                      Cancel invite
                    </button>
                  </div>
                  {message && (
                    <p className="alert alert-danger pprowmsg" role="alert">
                      {message}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {open === "invite" && (
        <InviteDialog
          viewer={viewer}
          workspaceName={workspaceName}
          companyName={companyName}
          onSent={(email, next) => {
            setJust(email);
            onNotice(next);
          }}
          onClose={onClose}
        />
      )}
    </>
  );
}
