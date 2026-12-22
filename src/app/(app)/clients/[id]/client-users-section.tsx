"use client";

// The client users of one client company (S30 mockup). The server enforces
// every rule shown here.
import { useState } from "react";
import { localDay } from "@/lib/dates";
import { INVITE_LIFETIME_DAYS } from "@/lib/invite";
import { NoticeBanner } from "../../_components/notice-banner";
import { useAction } from "../../people/use-action";
import { useDialog } from "../use-dialog";
import type { ClientUserView } from "./client-user-rows";
import {
  cancelClientInvitation,
  resendClientInvitation,
} from "./client-users-actions";
import {
  DeactivateDialog,
  InviteDialog,
  NOT_SENT,
  ReactivateDialog,
} from "./client-users-dialogs";

type Person = Extract<ClientUserView, { kind: "active" | "deactivated" }>;

type Open =
  | { kind: "invite" }
  | { kind: "deactivate" | "reactivate"; person: Person };

function RowButton({
  label,
  who,
  busy,
  onClick,
}: {
  label: string;
  who: string;
  busy?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className="btn btn-secondary btn-small"
      type="button"
      aria-label={`${label}: ${who}`}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      onClick={busy ? undefined : onClick}
    >
      {label}
    </button>
  );
}

const BADGES = {
  active: ["st-active", "Active"],
  invited: ["st-invited", "Invited"],
  deactivated: ["st-off", "Deactivated"],
} as const;

export function ClientUsersSection({
  viewer,
  client,
  users,
}: {
  viewer: string;
  client: { id: string; name: string };
  users: ClientUserView[];
}) {
  const { notice, open, show, onNotice, onClose } = useDialog<Open>();
  const [busy, setBusy] = useState<string | null>(null);
  const { run } = useAction();
  const dialog = { viewer, client, onNotice, onClose };
  // `show` also clears the notice, and `onNotice` is the notice's own setter.
  const clear = () => onNotice(null);

  const failed = (title: string) => {
    setBusy(null);
    onNotice({ tone: "danger", title, text: "Please try again." });
  };

  function resend(id: string, email: string) {
    if (busy) return;
    clear();
    setBusy(id);
    void run(
      () => resendClientInvitation(viewer, client.id, id),
      (result) => {
        setBusy(null);
        if (result.status === "denied") {
          return onNotice({
            tone: "danger",
            title: `You do not have permission to change client users for ${client.name}.`,
            text: "Ask your workspace Admin.",
          });
        }
        if (result.status === "sent") {
          const expires = new Date(Date.now() + INVITE_LIFETIME_DAYS * 86_400_000);
          onNotice({
            tone: "info",
            title: `Invitation resent to ${result.email}.`,
            text: `The new link expires on ${localDay(expires)}.`,
          });
        } else if (result.status === "not-sent") {
          onNotice(NOT_SENT);
        } else if (result.status === "joined") {
          onNotice({
            tone: "danger",
            title: `${result.name} has already joined.`,
            text: "Deactivate them if they should not have access.",
          });
        } else {
          onNotice({
            tone: "danger",
            title: `The invitation to ${email} no longer exists.`,
          });
        }
      },
      () => failed("We could not resend the invitation."),
    );
  }

  function cancel(id: string, email: string) {
    if (busy) return;
    clear();
    setBusy(id);
    void run(
      () => cancelClientInvitation(viewer, client.id, id),
      (result) => {
        setBusy(null);
        if (result.status === "denied") {
          return onNotice({
            tone: "danger",
            title: `You do not have permission to change client users for ${client.name}.`,
            text: "Ask your workspace Admin.",
          });
        }
        onNotice(
          result.status === "joined"
            ? {
                tone: "danger",
                title: `${result.name} has already joined.`,
                text: "Deactivate them if they should not have access.",
              }
            : {
                tone: "info",
                title: `Invitation to ${email} cancelled.`,
                text: "The link no longer works.",
              },
        );
      },
      () => failed("We could not cancel the invitation."),
    );
  }

  return (
    <section className="clist" aria-labelledby="client-users-heading">
      <NoticeBanner notice={notice} />
      <div className="shead">
        <div>
          <h2 id="client-users-heading">
            Client users <span className="count">{users.length}</span>
          </h2>
          <p>
            People at {client.name} who sign in to see the work you share with
            them.
          </p>
        </div>
        <button
          className="btn btn-primary"
          type="button"
          onClick={() => show({ kind: "invite" })}
        >
          Invite client user
        </button>
      </div>
      {users.length > 0 ? (
        <ul>
          {users.map((user) => {
            const [style, label] = BADGES[user.kind];
            const who = user.kind === "invited" ? user.email : user.name;
            return (
              <li className="person" key={`${user.kind}-${user.id}`}>
                <div className="pid">
                  <strong>{who}</strong>
                  {user.kind !== "invited" && (
                    <span>{user.erased ? "Personal data erased" : user.email}</span>
                  )}
                  {user.kind === "invited" && user.emailFailed && (
                    <span className="flag">Email not sent</span>
                  )}
                  {user.kind === "invited" && user.expired && (
                    <span className="warnline">{user.expired}</span>
                  )}
                  <span>{user.when}</span>
                </div>
                <div className="prole">
                  <span className={`badge ${style}`}>{label}</span>
                </div>
                <div className="pact">
                  {user.kind === "active" && (
                    <RowButton
                      label="Deactivate"
                      who={who}
                      onClick={() => show({ kind: "deactivate", person: user })}
                    />
                  )}
                  {user.kind === "deactivated" && !user.erased && (
                    <RowButton
                      label="Reactivate"
                      who={who}
                      onClick={() => show({ kind: "reactivate", person: user })}
                    />
                  )}
                  {user.kind === "invited" && (
                    <>
                      <RowButton
                        label={busy === user.id ? "Sending..." : "Resend"}
                        who={who}
                        busy={busy === user.id}
                        onClick={() => resend(user.id, user.email)}
                      />
                      <RowButton
                        label="Cancel invite"
                        who={who}
                        busy={busy === user.id}
                        onClick={() => cancel(user.id, user.email)}
                      />
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="empty wide">
          <h3>No client users yet</h3>
          <p>
            Invite someone at {client.name} so they can see the work you share
            with them. Each person gets their own sign-in link by email.
          </p>
        </div>
      )}
      {open?.kind === "invite" && <InviteDialog {...dialog} />}
      {open?.kind === "deactivate" && (
        <DeactivateDialog {...dialog} person={open.person} />
      )}
      {open?.kind === "reactivate" && (
        <ReactivateDialog {...dialog} person={open.person} />
      )}
    </section>
  );
}
