"use client";

// "After a client approves" (S37 mockup states 33 to 42): the status a task
// moves to when someone at the client company approves. Any status may be
// chosen; it applies to later approvals only. The server checks again. It is
// loaded on its own, so that only this section waits or fails (S118).
import { unstable_rethrow } from "next/navigation";
import { useEffect, useId, useState } from "react";
import type { StatusSettings } from "@/server/work/status-settings";
import { Busy } from "@/app/_components/ui";
import { postApprovalTarget } from "@/lib/approval-decision";
import { useAction } from "../../people/use-action";
import { loadPostApproval, savePostApprovalStatus } from "./actions";

type Message =
  | { tone: "info" | "danger"; title: string; text?: string }
  | null;

/** A status read on its own: which one it is, once that is known. */
type Reading =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "known"; id: string | null };

/**
 * The setting, and `target`: where an approval moves a task. The target cannot
 * be removed, so while it is not known nothing may be offered for removal.
 */
export function usePostApproval(viewer: string, settings: StatusSettings) {
  const [chosen, setChosen] = useState<Reading>({ state: "loading" });
  // Bumped to read it again.
  const [tick, setTick] = useState(0);

  // Also read again with each new list: the page then shows the latest of both.
  useEffect(() => {
    let live = true;
    void loadPostApproval(viewer)
      .catch((error) => {
        unstable_rethrow(error);
        return { status: "failed" } as const;
      })
      .then((result) => {
        if (!live) return;
        if (result.status === "ok") {
          setChosen({ state: "known", id: result.chosenId });
        } else {
          // A failed second read keeps what is showing; the server checks anyway.
          setChosen((now) => (now.state === "known" ? now : { state: "failed" }));
        }
      });
    return () => {
      live = false;
    };
  }, [viewer, settings, tick]);

  const target: Reading =
    chosen.state === "known"
      ? {
          state: "known",
          id:
            postApprovalTarget(
              settings.statuses.map((status, position) => ({
                ...status,
                position,
              })),
              chosen.id,
            )?.id ?? null,
        }
      : chosen;
  return {
    target,
    retry: () => {
      setChosen({ state: "loading" });
      setTick((now) => now + 1);
    },
    saved: (id: string) => setChosen({ state: "known", id }),
  };
}

export function PostApproval({
  viewer,
  settings,
  target,
  onRetry,
  onSaved,
}: {
  viewer: string;
  settings: StatusSettings;
  target: Reading;
  onRetry: () => void;
  onSaved: (id: string) => void;
}) {
  const [message, setMessage] = useState<Message>(null);
  const heading = useId();
  return (
    <section className="settingbox post-approval" aria-labelledby={heading}>
      <h2 id={heading}>After a client approves</h2>
      <p>
        When someone at the client company approves a deliverable on the portal,
        the task moves to this status.
      </p>
      {target.state === "loading" ? (
        <>
          <div className="setrow" aria-hidden="true">
            <div className="field">
              <span className="skel" style={{ width: "60%" }} />
              <span className="skel" style={{ height: 44 }} />
            </div>
          </div>
          <p className="sr" role="status">
            Loading this setting...
          </p>
        </>
      ) : target.state === "failed" ? (
        <div className="alert alert-danger" role="alert">
          <strong>We could not load this setting.</strong>
          <p>Nothing has been changed.</p>
          <button
            className="btn btn-secondary btn-small"
            type="button"
            onClick={onRetry}
          >
            Try again
          </button>
        </div>
      ) : (
        <Chooser
          // The stored setting is what the select shows after a refresh.
          key={`${settings.revision}:${target.id}`}
          viewer={viewer}
          settings={settings}
          current={target.id}
          message={message}
          onMessage={setMessage}
          onSaved={onSaved}
        />
      )}
    </section>
  );
}

function Chooser({
  viewer,
  settings,
  current,
  message,
  onMessage,
  onSaved,
}: {
  viewer: string;
  settings: StatusSettings;
  current: string | null;
  message: Message;
  onMessage: (message: Message) => void;
  onSaved: (id: string) => void;
}) {
  const [value, setValue] = useState(current ?? settings.statuses[0]?.id ?? "");
  const { busy, run } = useAction();
  const id = useId();
  const picked = settings.statuses.find((status) => status.id === value);

  function save() {
    if (busy || !picked) return;
    onMessage(null);
    void run(
      () => savePostApprovalStatus(viewer, settings.revision, value),
      (result) => {
        if (result.status === "denied") {
          return onMessage({
            tone: "danger",
            title: "You cannot change this setting.",
            text: "Only a workspace Admin can.",
          });
        }
        if (result.status === "changed") {
          return onMessage({
            tone: "danger",
            title: "That status no longer exists.",
            text: "The list has been refreshed. Choose another status and save again.",
          });
        }
        onMessage({
          tone: "info",
          title: "Saved.",
          text: `Tasks a client approves from now on move to ${result.name}.`,
        });
        onSaved(value);
      },
      () =>
        onMessage({
          tone: "danger",
          title: "We could not save this.",
          text: "The setting is unchanged. Try again in a moment.",
        }),
    );
  }

  return (
    <>
      {message && (
        <div
          className={`alert alert-${message.tone}`}
          role={message.tone === "danger" ? "alert" : "status"}
        >
          <strong>{message.title}</strong>
          {message.text && ` ${message.text}`}
        </div>
      )}
      <div className="setrow">
        <div className="field">
          <label htmlFor={`${id}-s`}>
            After a client approves, move the task to:
          </label>
          <select
            id={`${id}-s`}
            value={value}
            disabled={busy}
            onChange={(event) => {
              setValue(event.target.value);
              onMessage(null);
            }}
          >
            {settings.statuses.map((status) => (
              <option key={status.id} value={status.id}>
                {status.name}
              </option>
            ))}
          </select>
        </div>
        <button
          className="btn btn-primary"
          type="button"
          disabled={busy}
          onClick={save}
        >
          {busy ? <Busy>Saving...</Busy> : "Save"}
        </button>
      </div>
      {picked && picked.category !== "DONE" && (
        <div className="alert alert-warning" role="note">
          {picked.name} is not a Completed status. Tasks approved by clients
          would still count as open in lists and counts.
        </div>
      )}
      <p className="hint">
        This status cannot be removed while it is chosen here. It applies to
        later approvals only; tasks already approved stay where they are. Only
        Admins can change it.
      </p>
    </>
  );
}
