"use client";

// Needs triage (E10 S82 mockup): the banner on a task an email made that has no
// client yet, and the panel that sets the client. Setting it clears the banner
// and the badge; the owner may be handed to the client's Manager in the same step.
import { unstable_rethrow } from "next/navigation";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import type { TriageForm } from "@/server/work/email-source";
import { usePageNotice } from "../../_components/page-notice";
import { TaskIcon } from "../task-icon";
import { loadTriageForm, saveTriageClient } from "./actions";
import { useEnded } from "./gate";

/** The event the "Set client" link in Details sends to open the panel. */
export const OPEN_SET_CLIENT = "task:set-client";

/** The link in the Details panel. */
export function SetClientLink() {
  return (
    <button
      className="linklike"
      type="button"
      onClick={() => window.dispatchEvent(new Event(OPEN_SET_CLIENT))}
    >
      Set client
    </button>
  );
}

export function TriageBanner({
  screen,
  taskKey,
  canSetClient,
}: {
  screen: string;
  taskKey: string;
  canSetClient: boolean;
}) {
  const ended = useEnded();
  const setNotice = usePageNotice();
  const headingId = useId();
  const selectId = useId();
  const errorId = `${selectId}-error`;
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<TriageForm | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [clientId, setClientId] = useState("");
  const [handOver, setHandOver] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const select = useRef<HTMLSelectElement>(null);
  const chosen = form?.clients.find((client) => client.id === clientId) ?? null;
  const chosenManager = chosen?.manager ?? null;

  async function show() {
    setOpen(true);
    setError(null);
    setSaveFailed(false);
    if (form) return;
    setLoading(true);
    setLoadFailed(false);
    try {
      const result = await loadTriageForm(screen, taskKey);
      if (result.status === "stale" || result.status === "filed") {
        return window.location.reload();
      }
      if (result.status === "denied") return ended("edit");
      if (result.status === "ok") setForm(result);
      else setLoadFailed(true);
    } catch (thrown) {
      unstable_rethrow(thrown); // The redirect to sign in.
      setLoadFailed(true);
    }
    setLoading(false);
  }

  const answer = useEffectEvent(() => void show());
  // The "Set client" link in Details opens the same panel.
  useEffect(() => {
    if (!canSetClient) return;
    window.addEventListener(OPEN_SET_CLIENT, answer);
    return () => window.removeEventListener(OPEN_SET_CLIENT, answer);
  }, [canSetClient]);

  useEffect(() => {
    if (open) heading.current?.focus();
  }, [open]);

  function cancel() {
    setOpen(false);
    opener.current?.focus();
  }

  async function save() {
    if (!form || saving) return;
    if (clientId === "") {
      setError("Choose a client to clear Needs triage.");
      select.current?.focus();
      return;
    }
    setError(null);
    setSaveFailed(false);
    setSaving(true);
    try {
      const result = await saveTriageClient(screen, taskKey, {
        clientId,
        version: form.version,
        handOver: handOver && chosenManager !== null,
      });
      if (result.status === "stale") return window.location.reload();
      if (result.status === "denied") return ended("edit");
      if (result.status === "invalid") setError(result.error);
      else if (result.status === "conflict") {
        // The page shows what is stored now; the notice outlasts the refresh.
        setNotice({
          tone: "warning",
          icon: "warn",
          title: result.client ? "Someone already set the client." : "This task has changed.",
          text: `${
            result.client
              ? `${result.client} was chosen${
                  result.by ? ` by ${result.by} on ${result.at}` : ""
                }. `
              : ""
          }Your change was not saved; the page shows the current task.`,
        });
        setOpen(false);
      } else if (result.status === "ok") {
        setNotice({
          tone: "info",
          icon: "ok",
          title: `Client set to ${result.client}.`,
          text: `Needs triage cleared.${
            result.owner ? ` The task is now owned by ${result.owner}.` : ""
          }`,
        });
        setOpen(false);
      } else setSaveFailed(true);
    } catch (thrown) {
      unstable_rethrow(thrown);
      setSaveFailed(true);
    }
    setSaving(false);
  }

  return (
    <>
      <div className="alert alert-warning es-banner withicon" role="note">
        <TaskIcon name="warn" />
        <div>
          <p>
            <strong>Needs triage.</strong> This email came to the workspace
            address and its sender is not mapped to a single client, so no
            client is set.
            {canSetClient ? " Choose the client to file it correctly." : ""}
          </p>
          {canSetClient && (
            <div className="actions">
              <button
                ref={opener}
                className="btn btn-primary btn-small"
                type="button"
                aria-expanded={open}
                onClick={() => void show()}
              >
                Set client
              </button>
            </div>
          )}
        </div>
      </div>
      {open && (
        <section className="panel es-set" aria-labelledby={headingId} aria-busy={saving}>
          <h2 id={headingId} tabIndex={-1} ref={heading}>
            Set client
          </h2>
          {loading && (
            <p className="muted" role="status">
              Loading clients...
            </p>
          )}
          {loadFailed && (
            <>
              <div className="alert alert-danger withicon" role="alert">
                <TaskIcon name="warn" />
                <div>
                  <strong>The clients did not load.</strong> Check your connection
                  and try again.
                </div>
              </div>
              <div className="actions">
                <button
                  className="btn btn-primary btn-small"
                  type="button"
                  onClick={() => void show()}
                >
                  Try again
                </button>
                <button className="btn btn-secondary btn-small" type="button" onClick={cancel}>
                  Cancel
                </button>
              </div>
            </>
          )}
          {form && (
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <p className="small muted">
                {taskKey} will be filed under this client. It stays Internal and
                keeps its owner unless you hand it over below.
              </p>
              {saveFailed && (
                <div className="alert alert-danger withicon" role="alert">
                  <TaskIcon name="warn" />
                  <div>
                    <strong>The client was not saved.</strong> Nothing was
                    changed. Check your connection and try again.
                  </div>
                </div>
              )}
              {form.clients.length === 0 ? (
                <p className="muted">
                  There is no client you can choose. Ask an Admin to set it.
                </p>
              ) : (
                <div className={error ? "field err" : "field"}>
                  <label htmlFor={selectId}>Client</label>
                  <select
                    id={selectId}
                    ref={select}
                    value={clientId}
                    disabled={saving}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? errorId : undefined}
                    onChange={(event) => {
                      setClientId(event.target.value);
                      setError(null);
                    }}
                  >
                    <option value="">Choose a client</option>
                    {form.clients.map((client) => (
                      <option key={client.id} value={client.id}>
                        {client.name}
                      </option>
                    ))}
                  </select>
                  {error && (
                    <p className="error-text" id={errorId} role="alert">
                      <TaskIcon name="info" size={16} /> {error}
                    </p>
                  )}
                </div>
              )}
              {chosenManager && (
                <label className="es-check">
                  <input
                    type="checkbox"
                    checked={handOver}
                    disabled={saving}
                    onChange={(event) => setHandOver(event.target.checked)}
                  />
                  <span>
                    Also hand this task to {chosenManager.name}, the Manager for{" "}
                    {chosen?.name}. The owner is now {form.owner}.
                  </span>
                </label>
              )}
              <div className="actions">
                <button
                  className="btn btn-primary"
                  type="submit"
                  aria-disabled={saving || form.clients.length === 0}
                >
                  {saving && <span className="spinner dark" aria-hidden="true" />}
                  {saving ? "Saving" : saveFailed ? "Try again" : "Save client"}
                </button>
                <button
                  className="btn btn-secondary"
                  type="button"
                  aria-disabled={saving}
                  onClick={() => !saving && cancel()}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </section>
      )}
    </>
  );
}
