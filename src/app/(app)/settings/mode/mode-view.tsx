"use client";

// Workspace mode (E08 S67 mockup). One switch; turning it never saves by itself,
// it always opens a confirm. The server checks settings.manage on every save.
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import {
  keptSentence,
  viewsSentence,
  type KeptData,
} from "@/lib/workspace-mode";
import { Busy } from "@/app/_components/ui";
import { AlertIcon, TickIcon } from "../../_components/state-icons";
import { PermissionLost } from "../../_components/states";
import { Modal } from "../../people/modal";
import { useAction } from "../../people/use-action";
import { dismissTemplateNotice, saveWorkspaceMode } from "./actions";

/** Where "Define your first custom field" leads (S68's page). */
export const FIRST_FIELD_HREF = "/settings/custom-fields";

const TOAST_MS = 6000;

const SIMPLE_POINTS = [
  "Tasks, clients, approvals and notifications",
  "No extra fields to maintain",
];
const ADVANCED_POINTS = [
  "Everything in Simple",
  "Custom fields, defined by an Admin",
];

export function ModeView({
  viewer,
  workspaceName,
  advanced: stored,
  kept,
  notice: storedNotice,
}: {
  viewer: string;
  workspaceName: string;
  advanced: boolean;
  kept: KeptData;
  /** "A template turned Advanced mode on", until this Admin dismisses it (E09 S71). */
  notice: { id: string; heading: string; text: string } | null;
}) {
  const [advanced, setAdvanced] = useState(stored);
  const [notice, setNotice] = useState(storedNotice);
  const [dismissFailed, setDismissFailed] = useState(false);
  /** The mode the open confirm would save; null when no confirm is open. */
  const [target, setTarget] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const [lost, setLost] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const { busy, run } = useAction();
  const heading = useId();
  const description = useId();

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  if (lost) return <PermissionLost what="change the workspace mode" />;

  function save(next: boolean, close: () => void) {
    if (busy) return;
    setFailed(false);
    void run(
      () => saveWorkspaceMode(viewer, next),
      (result) => {
        if (result.status === "denied") {
          setLost(true);
          return;
        }
        setAdvanced(result.advanced);
        setToast(
          result.advanced
            ? "Advanced mode is on. Custom fields are now available."
            : kept.fields > 0
              ? "Simple mode is on. Your custom field data is kept."
              : "Simple mode is on.",
        );
        close();
      },
      () => setFailed(true),
    );
  }

  function dismiss(id: string) {
    if (busy) return;
    setDismissFailed(false);
    void run(
      () => dismissTemplateNotice(viewer, id),
      (result) => {
        if (result.status === "denied") setLost(true);
        else setNotice(null);
      },
      () => setDismissFailed(true),
    );
  }

  const hasData = kept.fields > 0;

  return (
    <div className="wm">
      <p className="crumb">
        <Link href="/settings">Settings</Link> / Workspace mode
      </p>
      <div className="phead">
        <div>
          <h1>Workspace mode</h1>
          <p>Choose how much Open Task shows for everyone in {workspaceName}.</p>
        </div>
      </div>

      {notice && advanced && (
        <div className="alert alert-info tp-mode" role="status">
          <svg className="aico" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v5M12 8h.01" />
          </svg>
          <div>
            <p>
              <strong>{notice.heading}</strong> {notice.text}
            </p>
            {dismissFailed && (
              <p className="tp-err" role="alert">
                We could not dismiss this. Check your connection and try again.
              </p>
            )}
            <div className="tp-acts">
              <Link className="btn btn-secondary btn-small" href={FIRST_FIELD_HREF}>
                See custom fields
              </Link>
              <button
                className="btn btn-secondary btn-small"
                type="button"
                aria-disabled={busy || undefined}
                onClick={() => dismiss(notice.id)}
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="wm-live" role="status">
        {toast && <p className="wm-toast">{toast}</p>}
      </div>

      <section className="wm-card">
        <div className="wm-row">
          <div>
            <h2 id={heading}>Advanced mode</h2>
            <p className="wm-muted" id={description}>
              Adds custom fields: your own text, number, date and dropdown fields
              on tasks.
            </p>
          </div>
          <div className="wm-sw">
            <button
              className="wm-switch"
              type="button"
              role="switch"
              aria-checked={advanced}
              aria-labelledby={heading}
              aria-describedby={description}
              aria-busy={busy || undefined}
              onClick={() => {
                setFailed(false);
                setTarget(!advanced);
              }}
            />
            <span className="wm-state">{advanced ? "On" : "Off"}</span>
          </div>
        </div>

        <div className="wm-cmp">
          <div className={advanced ? undefined : "cur"}>
            <h3>{advanced ? "Simple" : "Simple (now)"}</h3>
            <ul>
              {SIMPLE_POINTS.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          </div>
          <div className={advanced ? "cur" : undefined}>
            <h3>{advanced ? "Advanced (now)" : "Advanced"}</h3>
            <ul>
              {ADVANCED_POINTS.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          </div>
        </div>

        {advanced ? (
          <p className="wm-next">
            <Link href={FIRST_FIELD_HREF}>
              {hasData ? "See custom fields" : "Define your first custom field"}
            </Link>
          </p>
        ) : hasData ? (
          <p className="wm-muted">
            Your {kept.fields} custom {kept.fields === 1 ? "field" : "fields"}{" "}
            and their values are saved. They return when you turn Advanced back
            on.
          </p>
        ) : (
          <p className="wm-muted">
            You can switch back at any time. Nothing you create in Advanced is
            deleted.
          </p>
        )}
      </section>

      {target !== null && (
        <Modal
          title={target ? "Turn on Advanced mode?" : "Switch back to Simple mode?"}
          busy={busy}
          onClose={() => {
            setTarget(null);
            setFailed(false);
          }}
        >
          {(close) => (
            <>
              {target ? (
                <TurnOn workspaceName={workspaceName} />
              ) : (
                <SwitchBack workspaceName={workspaceName} kept={kept} />
              )}
              {failed && (
                <div className="alert alert-danger wm-ic" role="alert">
                  <AlertIcon />
                  <strong>
                    {target
                      ? "Advanced mode was not turned on."
                      : "Simple mode was not turned on."}
                  </strong>{" "}
                  We could not save the change, so {workspaceName} is still in{" "}
                  {target ? "Simple" : "Advanced"} mode. Check your connection and
                  try again.
                </div>
              )}
              {busy && (
                <p className="wm-muted" role="status">
                  {target
                    ? "Turning on Advanced mode..."
                    : "Switching back to Simple mode..."}
                </p>
              )}
              <div className="dfoot sidebyside">
                <button
                  className="btn btn-secondary"
                  type="button"
                  data-autofocus
                  aria-disabled={busy || undefined}
                  onClick={() => !busy && close()}
                >
                  {target ? "Cancel" : "Keep Advanced"}
                </button>
                <button
                  className={busy ? "btn btn-primary wm-busy" : "btn btn-primary"}
                  type="button"
                  aria-disabled={busy || undefined}
                  aria-busy={busy || undefined}
                  onClick={() => save(target, close)}
                >
                  {busy ? (
                    <Busy>{target ? "Turning on..." : "Switching..."}</Busy>
                  ) : failed ? (
                    "Try again"
                  ) : target ? (
                    "Turn on Advanced"
                  ) : (
                    "Switch to Simple"
                  )}
                </button>
              </div>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}

function TurnOn({ workspaceName }: { workspaceName: string }) {
  return (
    <>
      <p>
        This changes {workspaceName} for everyone, now. After you turn it on:
      </p>
      <ul className="wm-list">
        <li>
          <strong>Settings</strong> gets a Custom fields item, where you define
          fields.
        </li>
        <li>
          <strong>Tasks</strong> get a Custom fields card and, in lists, field
          columns and a filter. These stay hidden until you have defined at
          least one field.
        </li>
        <li>Nothing changes for your clients: they never see custom fields.</li>
      </ul>
      <p>You can switch back to Simple whenever you like.</p>
    </>
  );
}

function SwitchBack({
  workspaceName,
  kept,
}: {
  workspaceName: string;
  kept: KeptData;
}) {
  const views = viewsSentence(kept.views);
  return (
    <>
      <p>For everyone in {workspaceName}, these are hidden:</p>
      <ul className="wm-list">
        <li>
          The <strong>Custom fields</strong> item in Settings, and the Custom
          fields card on tasks.
        </li>
        <li>
          Field columns and the Custom fields filter in task lists.
          {views && (
            <>
              {" "}
              <strong>{views.split(" ").slice(0, 3).join(" ")}</strong>{" "}
              {views.split(" ").slice(3).join(" ")}
            </>
          )}
        </li>
      </ul>
      <div className="alert alert-info wm-kept wm-ic">
        <TickIcon />
        <strong>Your data is kept.</strong> {keptSentence(kept)}
      </div>
    </>
  );
}
