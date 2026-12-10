"use client";

// "After a client approves" (S37 mockup states 33 to 42): the status a task
// moves to when someone at the client company approves. Any status may be
// chosen; it applies to later approvals only. The server checks again.
import { useId, useState } from "react";
import type { StatusSettings } from "@/server/work/status-settings";
import { Busy } from "@/app/_components/ui";
import { useAction } from "../../people/use-action";
import { savePostApprovalStatus } from "./actions";

type Message =
  | { tone: "info" | "danger"; title: string; text?: string }
  | null;

export function PostApproval({
  viewer,
  settings,
}: {
  viewer: string;
  settings: StatusSettings;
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
      {settings.postApprovalId === undefined ? (
        <div className="alert alert-danger" role="alert">
          <strong>We could not load this setting.</strong> Nothing has been
          changed.
        </div>
      ) : (
        <Chooser
          // The stored setting is what the select shows after a refresh.
          key={`${settings.revision}:${settings.postApprovalId}`}
          viewer={viewer}
          settings={settings}
          current={settings.postApprovalId}
          message={message}
          onMessage={setMessage}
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
}: {
  viewer: string;
  settings: StatusSettings;
  current: string | null;
  message: Message;
  onMessage: (message: Message) => void;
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
