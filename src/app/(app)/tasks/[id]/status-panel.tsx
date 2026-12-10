"use client";

// The Status panel of a task (S27 mockup): the status menu and Send for review.
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { ClientApprovalView } from "@/server/work/client-approval";
import type { StatusChoice, StatusPanelView } from "@/server/work/task-status";
import {
  NEEDS_DELIVERABLE,
  StatusMenu,
  WAITING_FOR_REVIEWER,
} from "../../_components/status-menu";
import { useAction } from "../../people/use-action";
import { StatusPill } from "../pill";
import { sendTaskForReview, setTaskStatus } from "./actions";
import { useEnded } from "./gate";
import { SentLog } from "./sent-log";
import {
  blockReason,
  ClientApprovalFailed,
  ClientApprovalPanel,
  SendToClient,
} from "./send-to-client";

type Message = {
  tone: "ok" | "error" | "warning";
  text: string;
  /** Announced at once, as an error is. */
  alert?: boolean;
  /** Shown as a boxed banner with this bold lead-in (S42). */
  title?: string;
  retry?: () => void;
  /** Send to client and Withdraw move focus to the notice. */
  focus?: boolean;
};

export function StatusPanel({
  screen,
  taskKey,
  panel,
  category,
  approval,
}: {
  screen: string;
  taskKey: string;
  panel: StatusPanelView;
  category: StatusChoice["category"];
  /** "failed" when only the approval part could not be loaded. */
  approval: ClientApprovalView | "failed";
}) {
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const { version, current, choices, hasDeliverable, canSend, reviewName } = panel;
  // What was just saved, until the refreshed page brings the stored version.
  const [saved, setSaved] = useState<{
    version: number;
    id: string;
    name: string;
    category: typeof category;
  } | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [sending, setSending] = useState(false);
  const { busy, run } = useAction();
  const reason = useId();
  const clientReason = useId();
  const ended = useEnded();
  useEffect(() => {
    if (message?.focus) noticeRef.current?.focus();
  }, [message]);
  const offer = approval !== "failed" && approval.mayAct ? approval : null;
  const shown =
    saved?.version === version
      ? saved
      : { id: current.id, name: current.name, category };

  function refused(result: { status: string }) {
    if (result.status === "denied") return ended("edit");
    if (result.status === "changed") {
      return setMessage({
        tone: "warning",
        text: `${taskKey} changed. Showing the latest.`,
      });
    }
    if (result.status === "needs-deliverable") {
      return setMessage({ tone: "error", text: NEEDS_DELIVERABLE });
    }
    if (result.status === "review-pending") {
      return setMessage({ tone: "error", text: WAITING_FOR_REVIEWER });
    }
    setMessage({
      tone: "error",
      text: "No status is set up for review. Ask an Admin to add one in Settings.",
    });
  }

  function change(statusId: string) {
    const choice = choices.find((one) => one.id === statusId);
    if (!choice) return;
    setMessage(null);
    void run(
      () => setTaskStatus(screen, taskKey, statusId, version),
      (result) => {
        if (result.status !== "ok") return refused(result);
        setSaved({
          version,
          id: choice.id,
          name: result.name,
          category: choice.category,
        });
        setMessage({ tone: "ok", text: `${taskKey} is now ${result.name}.` });
      },
      () =>
        setMessage({
          tone: "error",
          text: `${taskKey} did not save. Its status is still ${shown.name}.`,
          retry: () => change(statusId),
        }),
    );
  }

  function send() {
    if (!hasDeliverable || busy) return;
    setMessage(null);
    setSending(true);
    void run(
      () => sendTaskForReview(screen, taskKey, version),
      (result) => {
        setSending(false);
        if (result.status !== "ok") return refused(result);
        const target = choices.find((one) => one.name === result.name);
        setSaved({
          version,
          id: target?.id ?? current.id,
          name: result.name,
          category: target?.category ?? category,
        });
        setMessage({
          tone: "ok",
          text: `${taskKey} is now ${result.name}. A Manager of this client or an Admin can approve it.`,
        });
      },
      () => {
        setSending(false);
        setMessage({
          tone: "error",
          text: `${taskKey} did not send for review. Its status is still ${shown.name}.`,
          retry: send,
        });
      },
    );
  }

  const toNotice = (next: Omit<Message, "focus" | "retry">) =>
    setMessage({ ...next, focus: true });

  return (
    <>
    <section className="panel" aria-labelledby="status-heading">
      <h2 id="status-heading">Status</h2>
      <div className="srow">
        {choices.length > 0 ? (
          <StatusMenu
            taskKey={taskKey}
            current={shown}
            choices={choices}
            hasDeliverable={hasDeliverable}
            waitingForReviewer={
              panel.waitingForReviewer && shown.id === current.id
            }
            saving={busy && !sending}
            large
            onChoose={change}
          />
        ) : (
          <StatusPill status={shown} />
        )}
        {canSend && (
          <button
            type="button"
            className={offer ? "btn btn-secondary" : "btn btn-primary"}
            aria-disabled={hasDeliverable ? undefined : true}
            aria-describedby={reason}
            disabled={sending}
            onClick={send}
          >
            {sending && <span className="spinner" aria-hidden="true" />}
            {sending ? "Sending…" : "Send for review"}
          </button>
        )}
        {offer && (
          <SendToClient
            screen={screen}
            taskKey={taskKey}
            offer={offer}
            reasonId={clientReason}
            onMessage={toNotice}
          />
        )}
      </div>
      {(canSend || offer?.block) && (
        <div className="reasonrow">
          {canSend && (
            <p className="reason" id={reason}>
              {offer?.block ? "Send for review: " : ""}
              {hasDeliverable
                ? `Moves this task to ${reviewName} so a Manager can decide.`
                : NEEDS_DELIVERABLE}
            </p>
          )}
          {offer?.block && (
            <p className="reason" id={clientReason}>
              Send to client: {blockReason(offer)}
            </p>
          )}
        </div>
      )}
      {approval !== "failed" &&
        approval.decided?.movedTo &&
        approval.client &&
        saved === null && (
          <p className="reason" id="moved-by-client">
            {approval.decided.result === "approved"
              ? `Moved to ${approval.decided.movedTo} after ${approval.client.name} approved (the workspace setting).`
              : `Moved to ${approval.decided.movedTo} after ${approval.client.name} asked for changes.`}
          </p>
        )}
      {message?.title && (
        <div
          ref={noticeRef as unknown as RefObject<HTMLDivElement>}
          tabIndex={-1}
          className={`alert ${message.tone === "ok" ? "alert-info" : "alert-warning"}`}
          role={message.alert ? "alert" : "status"}
        >
          <strong>{message.title}</strong> {message.text}
        </div>
      )}
      {message && !message.title && (
        <p
          ref={noticeRef}
          tabIndex={message.focus ? -1 : undefined}
          className={
            message.tone === "ok"
              ? "ok"
              : message.tone === "error"
                ? "error-text"
                : "reason"
          }
          role={message.tone === "error" || message.alert ? "alert" : "status"}
        >
          {message.text}
          {message.retry && (
            <>
              {" "}
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={message.retry}
              >
                Try again
              </button>
            </>
          )}
        </p>
      )}
      {offer?.latestRequestId && offer.client && (
        <SentLog
          key={offer.latestRequestId}
          screen={screen}
          taskKey={taskKey}
          client={offer.client.name}
        />
      )}
    </section>
    {approval === "failed" ? (
      <ClientApprovalFailed />
    ) : (
      <ClientApprovalPanel
        screen={screen}
        taskKey={taskKey}
        view={approval}
        onMessage={toNotice}
      />
    )}
    </>
  );
}
