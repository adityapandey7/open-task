"use client";

// The Custom fields panel of the task page (E08 S69 mockup). Each field has its
// own Edit button and saves on its own, so each change is logged on its own.
// The same checks as the server run first (src/lib/custom-values.ts); the
// server checks again and is the last word.
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { length, TYPE_LABELS } from "@/lib/custom-fields";
import {
  ARCHIVED_OPTION,
  checkValue,
  dayShown,
  readDay,
  TEXT_BLANK,
  VALUE_TEXT_MAX,
  DAY_FROM_YEAR,
  DAY_TO_YEAR,
  type ValueField,
} from "@/lib/custom-values";
import type {
  CustomPanel,
  PanelField,
  PanelValue,
} from "@/server/work/custom-values";
import { HISTORY_CHANGED } from "./activity";
import { loadCustomPanel, saveCustomValue } from "./actions";

type Ready = Extract<NonNullable<CustomPanel>, { status: "ok" | "none" }>;

const NOT_SAVED_TITLE = (name: string) => `We couldn't save ${name}.`;

const Warn = () => (
  <svg className="aico" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3 2 20h20L12 3ZM12 10v4M12 17.5v.5" />
  </svg>
);

const Lock = () => (
  <svg className="cv-ic" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 11h14v9H5zM8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);

const Calendar = () => (
  <svg className="cv-ic" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </svg>
);

const Archive = () => (
  <svg className="cv-ic" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="3" y="4" width="18" height="4" rx="1" />
    <path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4" />
  </svg>
);

/** What shows while the panel loads apart from the page. */
export function CustomFieldsLoading() {
  return (
    <section className="panel cv" aria-labelledby="cv-loading" aria-busy="true">
      <h2 id="cv-loading">Custom fields</h2>
      <p className="hint" role="status">
        Loading custom fields
      </p>
      <div aria-hidden="true">
        {[1, 2, 3, 4].map((n) => (
          <span className="skel" key={n} style={{ height: 44, margin: "0 0 12px" }} />
        ))}
      </div>
    </section>
  );
}

const asField = (field: PanelField): ValueField => ({
  id: field.id,
  name: field.name,
  type: field.type,
  options: field.options.map((option) => ({ ...option, retired: false })),
});

/** What the editor starts with. */
function draftOf(field: PanelField): string {
  const value = field.value;
  if (!value) return "";
  return field.type === "DATE" ? dayShown(value.stored) : value.stored;
}

interface Editing {
  draft: string;
  error: string | null;
  saving: boolean;
  /** The save could not reach the server: the draft is kept. */
  failed: boolean;
}

export function CustomFieldsPanel({
  screen,
  taskKey,
  initial,
}: {
  screen: string;
  taskKey: string;
  /** "failed" if the card could not be loaded with the page. */
  initial: Ready | "failed";
}) {
  const headingId = useId();
  const idBase = useId();
  const [panel, setPanel] = useState<Ready | "failed">(initial);
  const [retrying, setRetrying] = useState(false);
  const [values, setValues] = useState<Record<string, PanelValue | null>>(() =>
    initial !== "failed" && initial.status === "ok"
      ? Object.fromEntries(initial.fields.map((f) => [f.id, f.value]))
      : {},
  );
  const [editing, setEditing] = useState<Record<string, Editing>>({});
  const [note, setNote] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const [moved, setMoved] = useState(false);
  const back = useRef<string | null>(null);
  const again = useRef<string | null>(null);
  const section = useRef<HTMLElement>(null);
  const dates = useRef<Record<string, HTMLInputElement | null>>({});

  // After an editor closes, the focus goes back to that field's Edit button.
  useEffect(() => {
    const id = back.current;
    if (!id) return;
    back.current = null;
    section.current
      ?.querySelector<HTMLElement>(`[data-cv-edit="${id}"]`)
      ?.focus();
  }, [editing]);

  // A refused value keeps the focus in its input, so the words are read there.
  useEffect(() => {
    const id = again.current;
    if (!id) return;
    again.current = null;
    document.getElementById(`${idBase}-${id}`)?.focus();
  }, [editing, idBase]);

  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 2500);
    return () => clearTimeout(timer);
  }, [flash]);

  async function reload() {
    setRetrying(true);
    try {
      const result = await loadCustomPanel(screen, taskKey);
      if (result.status === "stale") {
        window.location.reload();
        return;
      }
      if (result.status === "ok" && result.panel) {
        const next = result.panel;
        setPanel(next);
        if (next.status === "ok") {
          setValues(Object.fromEntries(next.fields.map((f) => [f.id, f.value])));
        }
      }
    } catch (error) {
      unstable_rethrow(error);
    } finally {
      setRetrying(false);
    }
  }

  if (panel === "failed" && retrying) return <CustomFieldsLoading />;
  if (panel === "failed") {
    return (
      <section className="panel cv" aria-labelledby={headingId}>
        <h2 id={headingId}>Custom fields</h2>
        <div className="alert alert-danger" role="alert">
          <Warn />
          <strong>We couldn&apos;t load the custom fields.</strong> Your values
          are safe. The rest of the task is shown.
          <div className="actions">
            <button
              className="btn btn-secondary btn-small"
              type="button"
              onClick={() => void reload()}
            >
              Try again
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (panel.status === "none") {
    return (
      <section className="panel cv" aria-labelledby={headingId}>
        <h2 id={headingId}>Custom fields</h2>
        <p className="muted">
          {panel.admin
            ? "No custom fields yet. Define fields such as Brand code or Campaign budget and they appear here on every task."
            : `No custom fields yet. Ask an Admin${panel.adminName ? ` (${panel.adminName})` : ""} to define them.`}
        </p>
        {panel.admin && (
          <Link className="btn btn-secondary" href="/settings/custom-fields">
            Define custom fields
          </Link>
        )}
      </section>
    );
  }

  const ready = panel;
  const edit = ready.edit && !lost;
  // Each field with the value it holds now, which a save may have changed.
  const live = (field: PanelField): PanelField => ({
    ...field,
    value: values[field.id] ?? null,
  });

  function begin(field: PanelField) {
    setNote(null);
    setEditing((all) => ({
      ...all,
      [field.id]: { draft: draftOf(field), error: null, saving: false, failed: false },
    }));
  }

  function close(id: string) {
    setEditing((all) => {
      const next = { ...all };
      delete next[id];
      return next;
    });
    back.current = id;
  }

  function change(id: string, draft: string) {
    setEditing((all) => ({
      ...all,
      [id]: { ...all[id], draft, error: null, failed: false },
    }));
  }

  /** The message under the input for what is typed now, or null if it can be saved. */
  function problem(field: PanelField, draft: string): string | null {
    if (field.type === "DROPDOWN") return null;
    if (draft.trim() === "") return TEXT_BLANK;
    const checked = checkValue(asField(field), draft);
    return checked.status === "invalid" ? checked.error : null;
  }

  async function save(field: PanelField, clear: boolean) {
    const state = editing[field.id];
    if (!state || state.saving) return;
    const draft = state.draft;
    let input: string | null = null;
    if (!clear) {
      if (field.type === "DROPDOWN") {
        // The value it already holds (even an archived option) is no change.
        if (draft === (field.value?.stored ?? "")) {
          close(field.id);
          return;
        }
        input = draft === "" ? null : draft;
      } else {
        const message = problem(field, draft);
        if (message) {
          again.current = field.id;
          setEditing((all) => ({ ...all, [field.id]: { ...state, error: message } }));
          return;
        }
        input = draft;
      }
    }
    setEditing((all) => ({
      ...all,
      [field.id]: { ...state, saving: true, error: null, failed: false },
    }));
    try {
      const result = await saveCustomValue(screen, taskKey, field.id, input);
      if (result.status === "stale") {
        window.location.reload();
        return;
      }
      if (result.status === "failed") {
        setEditing((all) => ({
          ...all,
          [field.id]: { ...state, saving: false, failed: true },
        }));
        return;
      }
      if (result.status === "denied") {
        setLost(true);
        setEditing({});
        return;
      }
      if (result.status === "changed") {
        setMoved(true);
        setEditing({});
        return;
      }
      if (result.status === "invalid") {
        again.current = field.id;
        setEditing((all) => ({
          ...all,
          [field.id]: { ...state, saving: false, error: result.error },
        }));
        return;
      }
      setValues((all) => ({ ...all, [field.id]: result.value }));
      close(field.id);
      setNote(`${field.name} saved.`);
      setFlash(field.id);
      if (result.changed) window.dispatchEvent(new Event(HISTORY_CHANGED));
    } catch (error) {
      unstable_rethrow(error);
      setEditing((all) => ({
        ...all,
        [field.id]: { ...state, saving: false, failed: true },
      }));
    }
  }

  const asked = ready.managers.length
    ? `Ask the owner, ${ready.owner}, or the Manager, ${ready.managers.join(" or ")}.`
    : `Ask the owner, ${ready.owner}.`;

  // Plain functions, not components: a component made here would be a new one
  // on every render and would lose the focus of a field being typed in.
  function renderRead(field: PanelField) {
    const value = values[field.id] ?? null;
    return (
      <li className="cv-row" key={field.id} data-field={field.id}>
        <span className="cv-n">
          {field.name}
          <small>{TYPE_LABELS[field.type]}</small>
        </span>
        <span
          className={
            (value ? "cv-v" : "cv-v none") + (flash === field.id ? " flash" : "")
          }
        >
          {value ? (
            <>
              {value.shown}
              {value.optionRetired && (
                <>
                  {" "}
                  <span className="badge plain">{ARCHIVED_OPTION}</span>
                </>
              )}
            </>
          ) : (
            "Not set"
          )}
        </span>
        {edit && (
          <span className="cv-a">
            <button
              className="btn btn-secondary btn-small"
              type="button"
              data-cv-edit={field.id}
              aria-label={`Edit ${field.name}`}
              onClick={() => begin(field)}
            >
              Edit
            </button>
          </span>
        )}
      </li>
    );
  }

  function renderForm(field: PanelField) {
    const state = editing[field.id];
    const inputId = `${idBase}-${field.id}`;
    const hintId = `${inputId}-h`;
    const errorId = `${inputId}-e`;
    const count = field.type === "TEXT" ? length(state.draft.trim()) : 0;
    const over = field.type === "TEXT" && count > VALUE_TEXT_MAX;
    const message =
      state.error ??
      (over ? `${field.name} must be ${VALUE_TEXT_MAX} characters or fewer. Remove ${count - VALUE_TEXT_MAX} ${count - VALUE_TEXT_MAX === 1 ? "character" : "characters"}.` : null);
    const describedBy =
      [message ? errorId : null, hintId].filter(Boolean).join(" ") || undefined;
    const common = {
      id: inputId,
      "aria-invalid": message ? true : undefined,
      "aria-describedby": describedBy,
      disabled: state.saving,
    } as const;
    function submit(event: FormEvent) {
      event.preventDefault();
      void save(field, false);
    }
    return (
      <li className="cv-row editing" key={field.id} data-field={field.id}>
        <span className="cv-n">
          <label htmlFor={inputId}>{field.name}</label>
          <small>{TYPE_LABELS[field.type]}</small>
        </span>
        <form
          className="cv-v wide"
          noValidate
          onSubmit={submit}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !state.saving) {
              event.preventDefault();
              close(field.id);
            }
          }}
        >
          {state.failed && (
            <div className="alert alert-danger" role="alert">
              <Warn />
              <div>
                <p>
                  <strong>{NOT_SAVED_TITLE(field.name)}</strong> Nothing was
                  changed and nothing was logged. Check your connection and try
                  again.
                </p>
                <button
                  className="btn btn-secondary btn-small"
                  type="button"
                  onClick={() => void save(field, false)}
                >
                  Try again
                </button>
              </div>
            </div>
          )}
          {field.type === "TEXT" && (
            <>
              <input
                {...common}
                type="text"
                className="cv-input"
                autoComplete="off"
                value={state.draft}
                ref={(node) => {
                  if (node && !node.dataset.seen) {
                    node.dataset.seen = "1";
                    node.focus();
                  }
                }}
                onChange={(event) => change(field.id, event.target.value)}
              />
              <p className={over ? "cv-count bad" : "cv-count"} id={hintId}>
                {count} of {VALUE_TEXT_MAX}
              </p>
            </>
          )}
          {field.type === "NUMBER" && (
            <>
              <input
                {...common}
                type="text"
                inputMode="decimal"
                className="cv-input"
                autoComplete="off"
                value={state.draft}
                ref={(node) => {
                  if (node && !node.dataset.seen) {
                    node.dataset.seen = "1";
                    node.focus();
                  }
                }}
                onChange={(event) => change(field.id, event.target.value)}
              />
              <p className="hint" id={hintId}>
                A number, for example 150000 or 1250.50. Up to 2 decimals.
              </p>
            </>
          )}
          {field.type === "DATE" && (
            <>
              <div className="cv-datewrap">
                <input
                  {...common}
                  type="text"
                  className="cv-input"
                  autoComplete="off"
                  value={state.draft}
                  ref={(node) => {
                    if (node && !node.dataset.seen) {
                      node.dataset.seen = "1";
                      node.focus();
                    }
                  }}
                  onChange={(event) => change(field.id, event.target.value)}
                />
                <button
                  className="btn btn-secondary"
                  type="button"
                  aria-label="Open calendar"
                  disabled={state.saving}
                  onClick={() => dates.current[field.id]?.showPicker?.()}
                >
                  <Calendar />
                </button>
                <input
                  type="date"
                  className="cv-picker"
                  tabIndex={-1}
                  aria-hidden="true"
                  min={`${DAY_FROM_YEAR}-01-01`}
                  max={`${DAY_TO_YEAR}-12-31`}
                  ref={(node) => {
                    dates.current[field.id] = node;
                  }}
                  value={(() => {
                    const read = readDay(state.draft);
                    return read.status === "ok" ? read.value : "";
                  })()}
                  onChange={(event) => {
                    const read = readDay(event.target.value);
                    if (read.status === "ok") change(field.id, dayShown(read.value));
                  }}
                />
              </div>
              <p className="hint" id={hintId}>
                Type a date such as 4 Jan 2027, or pick it from the calendar.
              </p>
            </>
          )}
          {field.type === "DROPDOWN" && (
            <>
              <select
                {...common}
                className="cv-input"
                value={state.draft}
                ref={(node) => {
                  if (node && !node.dataset.seen) {
                    node.dataset.seen = "1";
                    node.focus();
                  }
                }}
                onChange={(event) => change(field.id, event.target.value)}
              >
                <option value="">No value</option>
                {field.value?.optionRetired && (
                  <option value={field.value.stored}>
                    {field.value.shown} ({ARCHIVED_OPTION})
                  </option>
                )}
                {field.options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </select>
              <p className="hint" id={hintId}>
                Archived options are not offered.
              </p>
            </>
          )}
          {message && (
            <p className="cv-err" id={errorId} role="alert">
              {message}
            </p>
          )}
          <div className="cv-acts">
            <button
              className="btn btn-primary btn-small"
              type="submit"
              aria-disabled={state.saving || undefined}
            >
              {state.saving ? (
                <>
                  <span className="spinner" aria-hidden="true" />
                  Saving
                </>
              ) : (
                "Save"
              )}
            </button>
            <button
              className="btn btn-secondary btn-small"
              type="button"
              aria-disabled={state.saving || undefined}
              onClick={() => !state.saving && close(field.id)}
            >
              Cancel
            </button>
            {field.value && (
              <button
                className="linkbtn"
                type="button"
                aria-disabled={state.saving || undefined}
                onClick={() => !state.saving && void save(field, true)}
              >
                Clear value
              </button>
            )}
            {state.saving && (
              <span role="status" className="hint">
                Saving {field.name}
              </span>
            )}
          </div>
        </form>
      </li>
    );
  }

  return (
    <section className="panel cv" aria-labelledby={headingId} ref={section}>
      <h2 id={headingId}>Custom fields</h2>
      {lost && (
        <div className="alert alert-danger" role="alert">
          <Warn />
          <div>
            <p>
              <strong>You can&apos;t change this field any more.</strong> Nothing
              was saved.
            </p>
            {/* A full load: the page then shows what this person may do. */}
            <a className="btn btn-secondary btn-small" href={`/tasks/${taskKey}`}>
              Back to the task
            </a>
          </div>
        </div>
      )}
      {moved && (
        <div className="alert alert-danger" role="alert">
          <Warn />
          <div>
            <p>
              <strong>These fields changed while you were editing.</strong>{" "}
              Nothing was saved. Reload to see the current fields.
            </p>
            <button
              className="btn btn-secondary btn-small"
              type="button"
              onClick={() => window.location.reload()}
            >
              Reload
            </button>
          </div>
        </div>
      )}
      {!edit && !lost && (
        <p className="cv-lock">
          <Lock />
          You can view these fields but not change them. {asked}
        </p>
      )}
      <ul className="cv-list">
        {ready.fields.map(live).map((field) =>
          editing[field.id] ? renderForm(field) : renderRead(field),
        )}
      </ul>
      {ready.archived.length > 0 && (
        <>
          <h3 className="cv-sub">
            <Archive /> Archived fields
          </h3>
          <ul className="cv-list">
            {ready.archived.map((field) => (
              <li className="cv-row ro" key={field.id} data-field={field.id}>
                <span className="cv-n">
                  {field.name}
                  <small>{TYPE_LABELS[field.type]}</small>
                </span>
                <span className="cv-v">
                  {field.value?.shown}
                  <br />
                  <span className="cv-lock">
                    <Lock />
                    Archived
                    {field.archived?.by ? ` by ${field.archived.by}` : ""}
                    {field.archived ? ` on ${field.archived.on}` : ""}. The value
                    is kept and can&apos;t be changed.
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="cv-live" role="status">
        {note && <p className="cv-toast">{note}</p>}
      </div>
    </section>
  );
}
