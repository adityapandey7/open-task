"use client";

// New status, Rename and Remove (S23 mockup).
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  CATEGORY_LABELS,
  checkStatusName,
  countsAs,
  MAX_STATUSES,
  ROLE_DUTIES,
  STATUS_NAME_MAX_LENGTH,
  taskCount,
  type Category,
} from "@/lib/status";
import type { StatusSettings } from "@/server/work/status-settings";
import { Busy } from "../../../_components/ui";
import { Modal } from "../../people/modal";
import type { Notice } from "../../people/notice";
import { useAction } from "../../people/use-action";
import { addStatus, removeStatus, renameStatus } from "./actions";

type Row = StatusSettings["statuses"][number];

interface Shared {
  viewer: string;
  settings: StatusSettings;
  onNotice: (notice: Notice) => void;
  onClose: () => void;
}

const CHANGED: Notice = {
  tone: "warning",
  title: "The statuses changed while you were editing.",
  text: "This is the latest list. Make your change again.",
};

const DENIED: Notice = {
  tone: "danger",
  title: "You cannot change statuses.",
  text: "Only a workspace Admin can. Nothing was saved.",
};

function NameInput({
  id,
  value,
  busy,
  error,
  onChange,
}: {
  id: string;
  value: string;
  busy: boolean;
  /** A new object for each attempt, so that focus returns each time. */
  error: { message: string } | null;
  onChange: (value: string) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (error) field.current?.focus();
  }, [error]);
  return (
    <div className="field">
      <label htmlFor={id}>Name</label>
      <input
        ref={field}
        id={id}
        type="text"
        autoComplete="off"
        maxLength={STATUS_NAME_MAX_LENGTH}
        data-autofocus
        value={value}
        readOnly={busy}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && (
        <p className="error-text" id={`${id}-error`} role="alert">
          {error.message}
        </p>
      )}
    </div>
  );
}

function Footer({
  busy,
  close,
  children,
}: {
  busy: boolean;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <div className="dfoot">
      <button
        className="btn btn-secondary"
        type="button"
        disabled={busy}
        onClick={close}
      >
        Cancel
      </button>
      {children}
    </div>
  );
}

const failedAlert = (what: string) => (
  <div className="alert alert-danger" role="alert">
    <strong>{what}</strong> Please try again.
  </div>
);

export function AddDialog({
  viewer,
  settings,
  categories,
  onNotice,
  onClose,
}: Shared & { categories: readonly Category[] }) {
  const { busy, run } = useAction();
  const [name, setName] = useState("");
  const [category, setCategory] = useState<Category>("ACTIVE");
  const [nameError, setNameError] = useState<{ message: string } | null>(null);
  const [problem, setProblem] = useState<"failed" | "limit" | null>(null);
  const atLimit = settings.statuses.length >= MAX_STATUSES;

  function submit(event: FormEvent, close: () => void) {
    event.preventDefault();
    setProblem(null);
    if (atLimit) return setProblem("limit");
    const check = checkStatusName(name);
    setNameError(
      check.status === "ok" ? null : { message: "Enter a name." },
    );
    if (check.status === "invalid") {
      return setNameError({ message: check.error });
    }
    if (check.status !== "ok") return;
    void run(
      () => addStatus(viewer, settings.revision, name, category),
      (result) => {
        if (result.status === "invalid") {
          return setNameError({ message: result.error });
        }
        if (result.status === "limit") return setProblem("limit");
        close();
        if (result.status === "denied") return onNotice(DENIED);
        if (result.status === "changed") return onNotice(CHANGED);
        onNotice({ tone: "info", title: `${result.name} added.` });
      },
      () => setProblem("failed"),
    );
  }

  return (
    <Modal title="New status" busy={busy} onClose={onClose}>
      {(close) => (
        <form noValidate onSubmit={(event) => submit(event, close)}>
          {problem === "failed" && !busy && failedAlert("We could not save.")}
          {(problem === "limit" || atLimit) && (
            <div className="alert alert-danger" role="alert">
              You already have {MAX_STATUSES} statuses. Remove one first.
            </div>
          )}
          <NameInput
            id="status-name"
            value={name}
            busy={busy}
            error={nameError}
            onChange={setName}
          />
          <div className="field">
            <label htmlFor="status-category">Category</label>
            <select
              id="status-category"
              value={category}
              disabled={busy}
              onChange={(event) => setCategory(event.target.value as Category)}
            >
              {categories.map((value) => (
                <option key={value} value={value}>
                  {CATEGORY_LABELS[value]}
                </option>
              ))}
            </select>
          </div>
          <p className="hint">
            Counts and views follow the category, not the name. It cannot be
            changed later.
          </p>
          <Footer busy={busy} close={close}>
            <button
              className="btn btn-primary"
              type="submit"
              disabled={busy}
              aria-disabled={atLimit ? true : undefined}
            >
              {busy ? <Busy>Adding...</Busy> : "Add status"}
            </button>
          </Footer>
        </form>
      )}
    </Modal>
  );
}

export function RenameDialog({
  viewer,
  settings,
  status,
  onNotice,
  onClose,
}: Shared & { status: Row }) {
  const { busy, run } = useAction();
  const [before] = useState(status);
  const [name, setName] = useState(before.name);
  const [nameError, setNameError] = useState<{ message: string } | null>(null);
  const [failed, setFailed] = useState(false);

  function submit(event: FormEvent, close: () => void) {
    event.preventDefault();
    setFailed(false);
    const check = checkStatusName(name);
    if (check.status !== "ok") {
      return setNameError({
        message: check.status === "invalid" ? check.error : "Enter a name.",
      });
    }
    setNameError(null);
    void run(
      () => renameStatus(viewer, settings.revision, before.id, name),
      (result) => {
        if (result.status === "invalid") {
          return setNameError({ message: result.error });
        }
        close();
        if (result.status === "denied") return onNotice(DENIED);
        if (result.status === "changed") return onNotice(CHANGED);
        onNotice({ tone: "info", title: `Renamed to ${result.name}.` });
      },
      () => setFailed(true),
    );
  }

  return (
    <Modal title="Rename status" busy={busy} onClose={onClose}>
      {(close) => (
        <form noValidate onSubmit={(event) => submit(event, close)}>
          {failed && !busy && failedAlert("We could not save.")}
          <NameInput
            id="status-name"
            value={name}
            busy={busy}
            error={nameError}
            onChange={setName}
          />
          <p className="hint">
            Category: {CATEGORY_LABELS[before.category]}. Counts keep treating
            these tasks as {countsAs(before.category)}.
          </p>
          <Footer busy={busy} close={close}>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? <Busy>Saving...</Busy> : "Save name"}
            </button>
          </Footer>
        </form>
      )}
    </Modal>
  );
}

export function RemoveDialog({
  viewer,
  settings,
  status,
  onNotice,
  onClose,
}: Shared & { status: Row }) {
  const { busy, run } = useAction();
  const [replacement, setReplacement] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // The current count, which may have changed since the page was drawn.
  const inUse = status.tasks > 0;
  const others = settings.statuses.filter((s) => s.id !== status.id);
  const chosen = others.find((s) => s.id === replacement);

  function submit(close: () => void) {
    setFailed(false);
    if (inUse && !chosen) return setError("Choose a status for those tasks.");
    setError(null);
    void run(
      () =>
        removeStatus(
          viewer,
          settings.revision,
          status.id,
          inUse ? chosen?.id : null,
        ),
      (result) => {
        if (result.status === "needs-replacement") {
          // Tasks arrived since the page was drawn; it is refreshed, so ask again.
          return setError("Choose a status for those tasks.");
        }
        close();
        if (result.status === "denied") return onNotice(DENIED);
        if (result.status === "changed") return onNotice(CHANGED);
        if (result.status === "post-approval") {
          return onNotice({
            tone: "danger",
            title: `${result.name} was not removed.`,
            text: "Tasks move to it after a client approves. Choose another status in After a client approves, save, then remove it.",
          });
        }
        if (result.status === "last-in-category") {
          return onNotice({
            tone: "danger",
            title: `${status.name} is the only ${CATEGORY_LABELS[status.category].toLowerCase()} status.`,
            text: "It cannot be removed.",
          });
        }
        if (result.status === "last-with-role") {
          return onNotice({
            tone: "danger",
            title: `${status.name} is ${ROLE_DUTIES[result.role]}.`,
            text: "It cannot be removed.",
          });
        }
        onNotice({
          tone: "info",
          title: `${result.name} removed.`,
          text:
            result.moved > 0
              ? `${taskCount(result.moved)} moved to ${result.to}.`
              : undefined,
        });
      },
      () => setFailed(true),
    );
  }

  return (
    <Modal title={`Remove "${status.name}"?`} busy={busy} onClose={onClose}>
      {(close) => (
        <div>
          {failed && !busy && failedAlert("We could not remove it.")}
          {inUse ? (
            <>
              <p>
                <strong>{taskCount(status.tasks)}</strong> use it. Choose the
                status they move to. This cannot be undone.
              </p>
              <div className="field">
                <label htmlFor="status-replacement">Move those tasks to</label>
                <select
                  id="status-replacement"
                  value={replacement}
                  disabled={busy}
                  data-autofocus
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? "status-replacement-error" : undefined}
                  onChange={(event) => {
                    setReplacement(event.target.value);
                    setError(null);
                  }}
                >
                  <option value="">Choose a status</option>
                  {others.map((other) => (
                    <option key={other.id} value={other.id}>
                      {other.name}
                    </option>
                  ))}
                </select>
                {error && (
                  <p
                    className="error-text"
                    id="status-replacement-error"
                    role="alert"
                  >
                    {error}
                  </p>
                )}
              </div>
              {chosen && chosen.category !== status.category && (
                <div className="alert alert-warning" role="note">
                  These {status.tasks} tasks will count as{" "}
                  {countsAs(chosen.category)}.
                </div>
              )}
            </>
          ) : (
            <p>No tasks use it.</p>
          )}
          <Footer busy={busy} close={close}>
            <button
              className="btn btn-danger"
              type="button"
              disabled={busy}
              onClick={() => submit(close)}
            >
              {busy ? (
                <Busy>Removing...</Busy>
              ) : inUse ? (
                `Move ${taskCount(status.tasks)} and remove`
              ) : (
                "Remove"
              )}
            </button>
          </Footer>
        </div>
      )}
    </Modal>
  );
}
