"use client";

// The list of custom fields (E08 S68 mockups 5, 6, 16, 19, 20, 21, 22): order,
// edit, archive and restore. Every change is saved at once by a server action
// that checks customfield.manage again.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  counterText,
  fieldMeta,
  MAX_FIELDS,
} from "@/lib/custom-fields";
import { Busy } from "@/app/_components/ui";
import { Modal } from "../../people/modal";
import { useAction } from "../../people/use-action";
import type { FieldView } from "@/server/work/custom-fields";
import { archiveField, moveField, restoreField } from "./actions";
import { archivedDate, FIELDS_HREF, Ico, TypeChip } from "./parts";

const TOAST_MS = 6000;

type Toast = { text: string; undo?: { id: string; name: string } };

type Failure =
  | { kind: "move" | "archive" | "restore"; id: string; direction?: "up" | "down" }
  | { kind: "gone" }
  | { kind: "denied" }
  | { kind: "simple" };

export function FieldsView({
  viewer,
  active,
  archived,
  created,
  saved,
}: {
  viewer: string;
  active: FieldView[];
  archived: FieldView[];
  /** The id of a field just made, for the "New" badge and the toast. */
  created: string | null;
  /** The name of a field just saved, for the toast. */
  saved: string | null;
}) {
  const router = useRouter();
  const { busy, run } = useAction();
  const [toast, setToast] = useState<Toast | null>(
    created
      ? {
          text: `"${active.find((f) => f.id === created)?.name ?? "The field"}" is created and now available on tasks.`,
        }
      : saved
        ? { text: "Field saved." }
        : null,
  );
  const fresh = created;
  const [announce, setAnnounce] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [asking, setAsking] = useState<FieldView | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [limitNote, setLimitNote] = useState(false);
  /** After a move, the button that should keep focus. */
  const refocus = useRef<string | null>(null);

  // The toast shows once: the address loses its marker, so a reload is quiet.
  useEffect(() => {
    // The router's own state travels with the entry, so Back and push still work.
    if (created || saved) {
      window.history.replaceState(window.history.state, "", FIELDS_HREF);
    }
  }, [created, saved]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!refocus.current) return;
    document
      .querySelector<HTMLElement>(`[data-move="${refocus.current}"]`)
      ?.focus();
    refocus.current = null;
  }, [active]);

  const full = active.length >= MAX_FIELDS;

  function move(field: FieldView, direction: "up" | "down") {
    if (busy) return;
    const index = field.place - 1;
    if (direction === "up" ? index === 0 : index === active.length - 1) return;
    setFailure(null);
    refocus.current = `${field.id}-${direction}`;
    void run(
      () => moveField(viewer, field.id, direction),
      (result) => {
        if (result.status === "denied") return setFailure({ kind: "denied" });
        if (result.status === "simple") return setFailure({ kind: "simple" });
        if (result.status === "changed") return setFailure({ kind: "gone" });
        const place = field.place + (direction === "up" ? -1 : 1);
        setAnnounce(
          `${field.name} moved ${direction}. Now ${place} of ${active.length}.`,
        );
      },
      () => setFailure({ kind: "move", id: field.id, direction }),
    );
  }

  function archive(field: FieldView, close: () => void) {
    if (busy) return;
    setFailure(null);
    void run(
      () => archiveField(viewer, field.id),
      (result) => {
        close();
        if (result.status === "denied") return setFailure({ kind: "denied" });
        if (result.status === "simple") return setFailure({ kind: "simple" });
        if (result.status === "changed") return setFailure({ kind: "gone" });
        setToast({
          text: `${field.name} archived.`,
          undo: { id: field.id, name: field.name },
        });
      },
      () => setFailure({ kind: "archive", id: field.id }),
    );
  }

  function restore(field: { id: string; name: string }, undo = false) {
    if (busy) return;
    setFailure(null);
    setLimitNote(false);
    void run(
      () => restoreField(viewer, field.id),
      (result) => {
        if (result.status === "denied") return setFailure({ kind: "denied" });
        if (result.status === "simple") return setFailure({ kind: "simple" });
        if (result.status === "changed") return setFailure({ kind: "gone" });
        if (result.status === "limit") return setLimitNote(true);
        setToast({
          text: undo
            ? `${field.name} is back on the task form.`
            : `${field.name} restored. It is last in the list.`,
        });
      },
      () => setFailure({ kind: "restore", id: field.id }),
    );
  }

  const noun = archived.length === 1 ? "field" : "fields";

  return (
    <div className="cf">
      <p className="crumb">
        <Link href="/settings">Settings</Link> / Custom fields
      </p>
      <div className="phead cf-phead">
        <div>
          <h1>Custom fields</h1>
          <p>
            Extra details for every task in the workspace.
            {active.length > 0 && " Order here is the order on the task form."}
          </p>
        </div>
        <div className="cf-pact">
          <span className={full ? "cf-counter full" : "cf-counter"}>
            {counterText(active.length)}
          </span>
          {full ? (
            <button
              className="btn btn-secondary cf-disabled"
              type="button"
              aria-disabled="true"
              aria-describedby="cf-cap-why"
            >
              <Ico name="lock" />
              New field
            </button>
          ) : (
            <Link className="btn btn-primary" href={`${FIELDS_HREF}/new`}>
              <Ico name="plus" />
              New field
            </Link>
          )}
        </div>
      </div>

      <div className="cf-live" role="status">
        {toast && (
          <div className="cf-toast">
            <Ico name="check" />
            <span>{toast.text}</span>
            {toast.undo && (
              <button
                className="cf-toastbtn"
                type="button"
                onClick={() => {
                  const undo = toast.undo!;
                  setToast(null);
                  restore(undo, true);
                }}
              >
                Undo
              </button>
            )}
            <button
              className="cf-toastbtn"
              type="button"
              onClick={() => setToast(null)}
            >
              Close
            </button>
          </div>
        )}
      </div>

      {full && (
        <div className="alert alert-warning cf-alert" id="cf-cap-why">
          <Ico name="info" />
          <div>
            <p>
              <strong>You have reached the limit of {MAX_FIELDS} custom fields.</strong>
            </p>
            <p>
              Archive a field you no longer use to make room. Archived fields
              keep their values and can be restored.
            </p>
          </div>
        </div>
      )}

      {failure && (
        <FailureAlert
          failure={failure}
          busy={busy}
          onRetry={() => {
            if (failure.kind === "move") {
              const field = active.find((f) => f.id === failure.id);
              if (field && failure.direction) move(field, failure.direction);
            } else if (failure.kind === "archive") {
              const field = active.find((f) => f.id === failure.id);
              if (field) setAsking(field);
              setFailure(null);
            } else if (failure.kind === "restore") {
              const field = archived.find((f) => f.id === failure.id);
              if (field) restore(field);
            } else {
              router.refresh();
              setFailure(null);
            }
          }}
        />
      )}

      {active.length === 0 ? (
        <div className="cf-empty">
          <h2>No custom fields yet</h2>
          <p>
            Add the details your team tracks on every task, such as a PO number,
            a contract value, a go-live date or a campaign type. Each field is
            text, a number, a date or a dropdown list.
          </p>
          <Link className="btn btn-primary" href={`${FIELDS_HREF}/new`}>
            <Ico name="plus" />
            Create your first field
          </Link>
        </div>
      ) : (
        <ol className="cf-list" aria-label="Custom fields in task-form order">
          {active.map((field) => (
            <li
              className={
                field.id === fresh ? "cf-row cf-hl cf-fresh" : "cf-row"
              }
              key={field.id}
            >
              <span className="cf-pos">{field.place}</span>
              <div>
                <span className="cf-name">
                  {field.name}
                  {field.id === fresh && <span className="badge"> New</span>}
                </span>
                <span className="cf-sub">
                  {fieldMeta({
                    type: field.type,
                    options: field.options.filter((o) => !o.retired).length,
                    tasks: field.tasks,
                  })}
                </span>
              </div>
              <div className="cf-chipcell">
                <TypeChip type={field.type} />
              </div>
              <div className="cf-acts">
                <button
                  className="btn btn-secondary btn-small cf-icon"
                  type="button"
                  data-move={`${field.id}-up`}
                  aria-label={`Move ${field.name} up`}
                  aria-disabled={field.place === 1 || busy || undefined}
                  onClick={() => move(field, "up")}
                >
                  <Ico name="up" />
                </button>
                <button
                  className="btn btn-secondary btn-small cf-icon"
                  type="button"
                  data-move={`${field.id}-down`}
                  aria-label={`Move ${field.name} down`}
                  aria-disabled={field.place === active.length || busy || undefined}
                  onClick={() => move(field, "down")}
                >
                  <Ico name="down" />
                </button>
                <Link
                  className="btn btn-secondary btn-small"
                  href={`${FIELDS_HREF}/${field.id}`}
                  aria-label={`Edit ${field.name}`}
                >
                  Edit
                </Link>
                <button
                  className="btn btn-secondary btn-small"
                  type="button"
                  aria-label={`Archive ${field.name}`}
                  onClick={() => {
                    setFailure(null);
                    setAsking(field);
                  }}
                >
                  <Ico name="archive" />
                  Archive
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
      <p className="cf-announce" role="status">
        {announce}
      </p>

      <div className="cf-sechead">
        <h2>Archived fields</h2>
        {archived.length > 0 ? (
          <button
            className="cf-linkbtn"
            type="button"
            aria-expanded={showArchived}
            aria-controls="cf-archived"
            onClick={() => setShowArchived(!showArchived)}
          >
            {showArchived
              ? "Hide archived fields"
              : `Show ${archived.length} archived ${noun}`}
          </button>
        ) : null}
      </div>
      {archived.length === 0 ? (
        <p className="cf-muted">
          Nothing is archived. Fields you archive are kept here and can be
          restored.
        </p>
      ) : (
        showArchived && (
          <>
            <p className="cf-muted">
              Kept with their values. Not on the task form or in filters.
            </p>
            <ul className="cf-list" id="cf-archived" aria-label="Archived custom fields">
              {archived.map((field) => (
                <li className="cf-row cf-arch" key={field.id}>
                  <span className="cf-pos">
                    <Ico name="archive" />
                  </span>
                  <div>
                    <span className="cf-name">
                      {field.name} <span className="badge plain">Archived</span>
                    </span>
                    <span className="cf-sub">
                      Archived{" "}
                      {field.archivedAt ? archivedDate(field.archivedAt) : ""}
                      {field.archivedByName ? ` by ${field.archivedByName}` : ""}
                      {" · "}values on {field.tasks}{" "}
                      {field.tasks === 1 ? "task" : "tasks"}
                    </span>
                    {full && (
                      <span className="cf-why" id={`cf-why-${field.id}`}>
                        <Ico name="info" />
                        You have {MAX_FIELDS} of {MAX_FIELDS} active fields.
                        Archive another field to restore this one.
                      </span>
                    )}
                  </div>
                  <div className="cf-chipcell">
                    <TypeChip type={field.type} />
                  </div>
                  <div className="cf-acts">
                    <button
                      className="btn btn-secondary btn-small"
                      type="button"
                      aria-label={`Restore ${field.name}`}
                      aria-disabled={full || busy || undefined}
                      aria-describedby={full ? `cf-why-${field.id}` : undefined}
                      onClick={() => !full && restore(field)}
                    >
                      <Ico name="restore" />
                      Restore
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )
      )}
      {limitNote && (
        <div className="alert alert-warning cf-alert" role="alert">
          <Ico name="info" />
          <div>
            <p>
              <strong>The field was not restored.</strong>
            </p>
            <p>
              You have {MAX_FIELDS} of {MAX_FIELDS} active fields. Archive
              another field to restore this one.
            </p>
          </div>
        </div>
      )}

      {asking && (
        <Modal
          title={`Archive "${asking.name}"?`}
          busy={busy}
          onClose={() => setAsking(null)}
        >
          {(close) => (
            <div className="cf-dlg">
              <p>
                The field will leave the task form and the filters. Nothing is
                deleted:
              </p>
              <ul className="cf-dlist">
                <li>
                  {asking.tasks > 0
                    ? `Its values on ${asking.tasks} ${asking.tasks === 1 ? "task" : "tasks"} are kept.`
                    : "Any values it holds are kept."}
                </li>
                <li>History still shows it as &quot;{asking.name} (archived)&quot;.</li>
                {asking.views > 0 && (
                  <li>
                    {asking.views} saved {asking.views === 1 ? "view" : "views"} that{" "}
                    {asking.views === 1 ? "filters" : "filter"} by it{" "}
                    {asking.views === 1 ? "keeps" : "keep"} working and show it as
                    archived.
                  </li>
                )}
                <li>You can restore it at any time.</li>
              </ul>
              <div className="dfoot sidebyside">
                <button
                  className="btn btn-secondary"
                  type="button"
                  data-autofocus
                  aria-disabled={busy || undefined}
                  onClick={() => !busy && close()}
                >
                  Cancel
                </button>
                <button
                  className="btn btn-danger"
                  type="button"
                  aria-disabled={busy || undefined}
                  aria-busy={busy || undefined}
                  onClick={() => archive(asking, close)}
                >
                  {busy ? <Busy>Archiving...</Busy> : "Archive field"}
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

function FailureAlert({
  failure,
  busy,
  onRetry,
}: {
  failure: Failure;
  busy: boolean;
  onRetry: () => void;
}) {
  const { title, body, retry } = describe(failure);
  const simple = failure.kind === "simple";
  return (
    <div
      className={simple ? "alert alert-warning cf-alert" : "alert alert-danger cf-alert"}
      role="alert"
    >
      <Ico name={simple ? "info" : "warn"} />
      <div>
        <p>
          <strong>{title}</strong>
        </p>
        <p>{body}</p>
        {simple ? (
          <Link className="btn btn-secondary btn-small" href="/settings/mode">
            Open workspace mode
          </Link>
        ) : failure.kind === "denied" ? (
          <Link className="btn btn-secondary btn-small" href="/settings">
            Back to Settings
          </Link>
        ) : (
          <button
            className="btn btn-secondary btn-small"
            type="button"
            aria-disabled={busy || undefined}
            onClick={() => !busy && onRetry()}
          >
            {retry}
          </button>
        )}
      </div>
    </div>
  );
}

function describe(failure: Failure): {
  title: string;
  body: string;
  retry: string;
} {
  switch (failure.kind) {
    case "move":
      return {
        title: "We could not save the new order.",
        body: "The list is back in its previous order.",
        retry: "Try again",
      };
    case "archive":
      return {
        title: "We could not archive the field.",
        body: "Nothing was changed. Check your connection and try again.",
        retry: "Try again",
      };
    case "restore":
      return {
        title: "We could not restore the field.",
        body: "Nothing was changed. Check your connection and try again.",
        retry: "Try again",
      };
    case "denied":
      return {
        title: "You can no longer manage custom fields.",
        body: "Your role changed while the page was open. Nothing was saved. Ask a workspace Admin to make the change.",
        retry: "",
      };
    case "simple":
      return {
        title: "Advanced mode was switched off.",
        body: "Custom fields are only available in Advanced mode. Nothing was saved. Your fields and values are kept, and they come back when Advanced mode is switched on again.",
        retry: "",
      };
    default:
      return {
        title: "This list changed.",
        body: "Another Admin changed the fields while this page was open. Nothing was saved. Reload the list and try again.",
        retry: "Reload the list",
      };
  }
}
