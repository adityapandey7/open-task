"use client";

// Send to client, its confirmation, and the Client approval panel with
// Withdraw request (S35 mockup). Only offered to an Admin or the client's
// Manager; the server checks again.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useId, useState, type ReactNode } from "react";
import { APPROVAL_LINK_DAYS } from "@/lib/approval-link";
import { APPROVAL_REMINDER_AFTER_HOURS } from "@/lib/approval-message";
import type { Delivery } from "@/server/work/approval-messages";
import type {
  ClientApprovalView,
  SendBlock,
} from "@/server/work/client-approval";
import { NEEDS_DELIVERABLE } from "../../_components/status-menu";
import { Modal } from "../../people/modal";
import { useAction } from "../../people/use-action";
import { sendTaskToClient, withdrawTaskApproval } from "./actions";
import { ReminderBlock } from "./reminder-block";

/** What the Status panel says after one of these. */
export interface PanelMessage {
  tone: "ok" | "error" | "warning";
  text: string;
  /** Announced at once, as an error is. */
  alert?: boolean;
  /** Shown as a boxed banner with this bold lead-in. */
  title?: string;
}

type Offer = Pick<
  ClientApprovalView,
  "client" | "block" | "latest" | "recipients" | "waitingName"
>;

/** Why Send to client is disabled, in words. */
export function blockReason(offer: Offer) {
  const reasons: Record<SendBlock, ReactNode> = {
    pending: "Already waiting for the client.",
    "no-client": "This task has no client.",
    "no-deliverable": NEEDS_DELIVERABLE,
    "no-users": (
      <>
        This client has no active client users yet.{" "}
        {offer.client && (
          <Link href={`/clients/${offer.client.id}#client-users-heading`}>
            Invite one first.
          </Link>
        )}
      </>
    ),
    "no-status":
      "No status is set up for client approval. Ask an Admin to add one in Settings.",
  };
  return offer.block ? reasons[offer.block] : null;
}

/** The button, the reason it may be disabled and the confirmation. */
export function SendToClient({
  screen,
  taskKey,
  offer,
  reasonId,
  onMessage,
}: {
  screen: string;
  taskKey: string;
  offer: Offer;
  reasonId: string;
  onMessage: (message: PanelMessage) => void;
}) {
  const [open, setOpen] = useState(false);
  const { busy, run } = useAction();
  const [failed, setFailed] = useState(false);
  const [refused, setRefused] = useState(false);
  const { block, latest, client } = offer;
  const people = offer.recipients;
  const whatsapp = people.filter((person) => person.whatsapp).length;

  function send(close: () => void) {
    if (!latest || !client) return;
    setFailed(false);
    void run(
      () => sendTaskToClient(screen, taskKey, latest.id),
      (result) => {
        if (result.status === "denied") return setRefused(true);
        close();
        if (result.status === "ok") {
          return onMessage(sentNotice(result.client, result.delivery));
        }
        if (result.status === "changed") {
          return onMessage({
            tone: "error",
            text: result.latest
              ? `${taskKey} changed while you were sending it. ${result.latest.by} added version ${result.latest.version} of the deliverable. Nothing was shared. Check the task and send again.`
              : `${taskKey} changed while you were sending it. Nothing was shared. Check the task and send again.`,
          });
        }
        onMessage({
          tone: "warning",
          text: `${taskKey} changed. Showing the latest.`,
        });
      },
      () => setFailed(true),
    );
  }

  return (
    <>
      <button
        type="button"
        className="btn btn-primary"
        aria-haspopup="dialog"
        aria-disabled={block ? true : undefined}
        aria-describedby={reasonId}
        disabled={busy && !open}
        onClick={() => {
          if (block || busy) return;
          setFailed(false);
          setRefused(false);
          setOpen(true);
        }}
      >
        {busy && <span className="spinner" aria-hidden="true" />}
        {busy ? "Sending…" : "Send to client"}
      </button>
      {open && latest && client && (
        <Modal title={`Send ${taskKey} to ${client.name}`} busy={busy} onClose={() => setOpen(false)}>
          {(close) => (
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                send(close);
              }}
            >
              {refused ? (
                <>
                  <div className="alert alert-danger" role="alert">
                    <strong>You cannot send this task to the client.</strong>{" "}
                    Your access to {client.name} has changed. Nothing was
                    shared.
                  </div>
                  <div className="dfoot">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      data-autofocus
                      onClick={close}
                    >
                      Close
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {failed && (
                    <div className="alert alert-danger" role="alert">
                      <strong>Could not send.</strong> Nothing was shared and
                      nobody was messaged. Check your connection and try again.
                    </div>
                  )}
                  {!busy && (
                    <p>
                      Shares <strong>{taskKey}</strong> and{" "}
                      <strong>version {latest.version}</strong> of its
                      deliverable ({latest.label}) with {client.name} users and
                      asks for their approval. Internal comments stay private.
                      The task moves to <strong>{offer.waitingName}</strong>.
                    </p>
                  )}
                  {!busy && latest.whatsappFrom && (
                    <div className="alert alert-warning">
                      <strong>Version {latest.version} arrived by WhatsApp.</strong>{" "}
                      {latest.whatsappFrom} sent it, and it has not been shared
                      before. Check it is the one {client.name} should see.{" "}
                      <a href={`/api/tasks/${taskKey}/files/${latest.id}`} target="_blank" rel="noreferrer">
                        Open version {latest.version}
                      </a>
                    </div>
                  )}
                  <div className="req-summary">
                    <p>
                      <strong>
                        Email: {people.length}{" "}
                        {people.length === 1 ? "person" : "people"}.
                      </strong>
                      {!busy &&
                        " Each gets a personal link to review and decide."}
                    </p>
                    {whatsapp > 0 ? (
                      <p>
                        <strong>WhatsApp: {ofThem(whatsapp, people.length)}</strong>
                        {busy ? "." : ", because they turned it on in their profile."}
                      </p>
                    ) : (
                      !busy && (
                        <p>
                          Nobody at {client.name} has turned on WhatsApp, so no
                          WhatsApp messages are sent.
                        </p>
                      )
                    )}
                  </div>
                  {!busy && (
                    <>
                      <div className="req-label">Who will be messaged</div>
                      <ul className="req-who">
                        {people.map((person) => (
                          <li key={person.id}>
                            <div>
                              <strong>{person.name}</strong>
                              <span className="addr">{person.email}</span>
                            </div>
                            <div className="req-chips">
                              <span className="req-chip">Email</span>
                              {person.whatsapp ? (
                                <span className="req-chip">WhatsApp</span>
                              ) : (
                                <span className="req-chip no">Email only</span>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                      <p className="req-fine">
                        Links work for {APPROVAL_LINK_DAYS} days, or until
                        someone decides or you withdraw the request. If nobody
                        decides, one reminder goes out after{" "}
                        {APPROVAL_REMINDER_AFTER_HOURS / 24} days.
                        {whatsapp > 0 &&
                          " Messages contain only the task title, version and your agency name."}
                      </p>
                    </>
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
                      type="submit"
                      className="btn btn-primary"
                      disabled={busy}
                      aria-busy={busy || undefined}
                    >
                      {busy && <span className="spinner" aria-hidden="true" />}
                      {busy ? "Sending…" : failed ? "Try again" : "Send to client"}
                    </button>
                  </div>
                  {busy && (
                    <p className="req-fine" role="status">
                      Sending the request. Please wait.
                    </p>
                  )}
                </>
              )}
            </form>
          )}
        </Modal>
      )}
    </>
  );
}

/** "2 of them", or "1 person" when there is only the one. */
function ofThem(count: number, total: number) {
  return total === 1 ? "1 person" : `${count} of them`;
}

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** The line after Send, and whether some messages did not go out. */
export function sentNotice(client: string, delivery: Delivery): PanelMessage {
  const { emailsSent, whatsappSent, failed } = delivery;
  if (failed > 0) {
    return {
      tone: "warning",
      alert: true,
      title: `${plural(failed, "message", "messages")} did not go out.`,
      text: `Retry ${failed === 1 ? "it" : "them"} below. ${client} can still see the request in their portal.`,
    };
  }
  const parts = [plural(emailsSent, "email", "emails")];
  if (whatsappSent > 0) {
    parts.push(plural(whatsappSent, "WhatsApp message", "WhatsApp messages"));
  }
  return {
    tone: "ok",
    title: `Sent to ${client}.`,
    text: `${parts.join(" and ")} sent.`,
  };
}

/** The request that waits, with Withdraw request for those who may. */
export function ClientApprovalPanel({
  screen,
  taskKey,
  view,
  onMessage,
}: {
  screen: string;
  taskKey: string;
  view: ClientApprovalView;
  onMessage: (message: PanelMessage) => void;
}) {
  const { pending, client, mayAct } = view;
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [refused, setRefused] = useState(false);
  const { busy, run } = useAction();
  const heading = useId();
  if (!pending && view.decided && client) {
    const { decided } = view;
    const approved = decided.result === "approved";
    return (
      <section
        className={`panel approval settled ${approved ? "is-approved" : "is-changes"}`}
        id="approval"
        aria-labelledby={heading}
      >
        <h2 id={heading}>
          Client approval{" "}
          <span className={approved ? "badge" : "badge warn"}>
            {approved ? "Approved" : "Changes requested"}
          </span>
        </h2>
        <div className={`decision ${approved ? "approved" : "changes"}`}>
          <p>
            <strong className="tag">
              {approved ? "Approved by" : "Changes requested by"} {decided.by}
              {decided.byLink && " by link"}, {decided.at}
            </strong>
          </p>
          {decided.note && <blockquote>{decided.note}</blockquote>}
        </div>
        <dl>
          <div>
            <dt>Version decided</dt>
            <dd>
              Version {decided.version}
              {mayAct && decided.label ? ` (${decided.label})` : ""}
            </dd>
          </div>
          <div>
            <dt>Sent by</dt>
            <dd>
              {decided.sentBy} on {decided.sentAt}
            </dd>
          </div>
        </dl>
        {mayAct && view.reminder && (
          <ReminderBlock
            screen={screen}
            taskKey={taskKey}
            version={`${decided.result}@${decided.at}`}
          />
        )}
      </section>
    );
  }
  if (!pending && view.closed && client) {
    const { closed } = view;
    return (
      <section
        className="panel approval settled is-closed"
        id="approval"
        aria-labelledby={heading}
      >
        <h2 id={heading}>
          Client approval{" "}
          <span className="badge plain">
            {closed.kind === "withdrawn" ? "Withdrawn" : "Replaced"}
          </span>
        </h2>
        <dl>
          <div>
            <dt>Status</dt>
            <dd>{closed.status}</dd>
          </div>
          <div>
            <dt>Version sent</dt>
            <dd>
              Version {closed.version}
              {closed.label ? ` (${closed.label})` : ""}
            </dd>
          </div>
          <div>
            <dt>Sent by</dt>
            <dd>
              {closed.sentBy} on {closed.sentAt}
            </dd>
          </div>
        </dl>
        <ReminderBlock
          screen={screen}
          taskKey={taskKey}
          version={`${closed.kind}@${closed.sentAt}`}
        />
      </section>
    );
  }
  if (!pending || !client) return null;

  function withdraw(close: () => void) {
    if (!pending) return;
    setFailed(false);
    void run(
      () => withdrawTaskApproval(screen, taskKey, pending.id),
      (result) => {
        if (result.status === "denied") return setRefused(true);
        close();
        onMessage(
          result.status === "ok"
            ? {
                tone: "ok",
                text: result.name
                  ? `Approval request withdrawn. ${taskKey} is ${result.name} again.`
                  : "Approval request withdrawn.",
              }
            : {
                tone: "error",
                text: `${taskKey} changed while you were withdrawing. The request is no longer waiting. Nothing was withdrawn. Showing the latest.`,
              },
        );
      },
      () => setFailed(true),
    );
  }

  return (
    <section
      className="panel approval"
      id="approval"
      aria-labelledby={heading}
    >
      <h2 id={heading}>
        Client approval <span className="badge shared">Waiting</span>
      </h2>
      <dl>
        <div>
          <dt>Status</dt>
          <dd>
            Waiting for {client.name} since {pending.since}
          </dd>
        </div>
        <div>
          <dt>Version sent</dt>
          <dd>
            Version {pending.version}
            {mayAct && pending.label ? ` (${pending.label})` : ""}
          </dd>
        </div>
        <div>
          <dt>Sent by</dt>
          <dd>{pending.sentBy}</dd>
        </div>
      </dl>
      {mayAct && (
        <>
          <div className="srow">
            <button
              type="button"
              className="btn btn-secondary"
              aria-haspopup="dialog"
              disabled={busy && !open}
              onClick={() => {
                setFailed(false);
                setRefused(false);
                setOpen(true);
              }}
            >
              Withdraw request
            </button>
          </div>
          <p className="hint">
            Stops the request. The task stays shared with {client.name}.
          </p>
        </>
      )}
      {mayAct && view.reminder && (
        <ReminderBlock
          screen={screen}
          taskKey={taskKey}
          version={`pending@${pending.id}`}
        />
      )}
      {open && (
        <Modal
          title="Withdraw the approval request"
          busy={busy}
          onClose={() => setOpen(false)}
        >
          {(close) => (
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                withdraw(close);
              }}
            >
              {refused ? (
                <>
                  <div className="alert alert-danger" role="alert">
                    <strong>You cannot withdraw this request.</strong> Your
                    access to {client.name} has changed. Nothing was changed.
                  </div>
                  <div className="dfoot">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      data-autofocus
                      onClick={close}
                    >
                      Close
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {failed && (
                    <div className="alert alert-danger" role="alert">
                      <strong>We could not withdraw the request.</strong> It is
                      still waiting for {client.name}. Please try again.
                    </div>
                  )}
                  <p>
                    Stop asking {client.name} to approve{" "}
                    <strong>version {pending.version}</strong> of{" "}
                    <strong>{taskKey}</strong>? The request is closed
                    {pending.returnsTo ? (
                      <>
                        {" "}
                        and the task moves back to{" "}
                        <strong>{pending.returnsTo}</strong>
                      </>
                    ) : (
                      " and the task keeps its status"
                    )}
                    . It stays shared with {client.name}; make it Internal
                    afterwards if they should no longer see it.
                  </p>
                  <div className="dfoot">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      data-autofocus
                      disabled={busy}
                      onClick={close}
                    >
                      Keep request
                    </button>
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={busy}
                      aria-busy={busy || undefined}
                    >
                      {busy && <span className="spinner" aria-hidden="true" />}
                      {busy ? "Withdrawing…" : "Withdraw request"}
                    </button>
                  </div>
                </>
              )}
            </form>
          )}
        </Modal>
      )}
    </section>
  );
}

/** Only the approval part failed to load: nothing is offered until it does. */
export function ClientApprovalFailed() {
  const router = useRouter();
  const heading = useId();
  return (
    <section className="panel" aria-labelledby={heading}>
      <h2 id={heading}>Client approval</h2>
      <div className="alert alert-danger" role="alert">
        <strong>We could not load the approval status.</strong> Send to client
        is unavailable until it loads.
        <div className="actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => startTransition(() => router.refresh())}
          >
            Try again
          </button>
        </div>
      </div>
    </section>
  );
}
