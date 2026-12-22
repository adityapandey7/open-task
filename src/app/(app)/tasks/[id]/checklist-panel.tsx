"use client";

// The Checklist panel under Description (E08 S63 mockup). Every change saves at
// once: a tick shows before it is saved and is put back if it fails; an add,
// an edit and a remove show what the server stored.
import { unstable_rethrow } from "next/navigation";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  characters,
  checkItemText,
  checklistProgress,
  CHECKLIST_COUNTER_FROM,
  CHECKLIST_FULL_TEXT,
  CHECKLIST_FULL_TITLE,
  CHECKLIST_MAX_ITEMS,
  CHECKLIST_TEXT_MAX,
  CHECKLIST_UNDO_MS,
  cleanItemText,
  EMPTY_TO_EDIT,
  progressWords,
  spaceLeftHint,
  tooLong,
} from "@/lib/checklist";
import type {
  ChecklistItemView,
  ChecklistView,
  RemovedItem,
} from "@/server/work/checklist";
import {
  addChecklistItem,
  editChecklistItem,
  loadChecklist,
  removeChecklistItem,
  restoreChecklistItem,
  tickChecklistItem,
} from "./actions";
import { HISTORY_CHANGED } from "./activity";
import { useEnded } from "./gate";

const NOT_SAVED = "We could not save that. Please try again.";

/** What shows while the checklist loads apart from the page. */
export function ChecklistLoading() {
  return (
    <section className="panel cl" aria-labelledby="cl-loading" aria-busy="true">
      <div className="clhead">
        <h2 id="cl-loading">Checklist</h2>
      </div>
      <div aria-hidden="true">
        <span
          className="skel"
          style={{ height: 8, margin: "0 0 12px", borderRadius: 999 }}
        />
        {["100%", "92%", "78%"].map((width) => (
          <span
            className="skel"
            key={width}
            style={{ height: 32, width, margin: "0 0 8px" }}
          />
        ))}
      </div>
      <p className="muted" role="status" style={{ marginTop: 8 }}>
        Loading checklist...
      </p>
    </section>
  );
}

const Icon = ({ path, width = 2 }: { path: string; width?: number }) => (
  <svg
    viewBox="0 0 24 24"
    width="20"
    height="20"
    fill="none"
    stroke="currentColor"
    strokeWidth={width}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={path} />
  </svg>
);

const EDIT_PATH = "M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4";
const TRASH_PATH = "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3";
const CHECK_PATH = "m5 12.5 4.5 4.5L19 7.5";

/** A name for a button: long text is cut. */
const short = (text: string) =>
  characters(text) > 50 ? `${[...text].slice(0, 50).join("")}...` : text;

interface Failure {
  message: string;
  retry: () => void;
}

type Note = { tone: "ok" | "error"; text: string } | null;
type Focus =
  | { to: "check" | "edit"; id: string }
  | { to: "add" }
  | null;

export function ChecklistPanel({
  screen,
  taskKey,
  initial,
}: {
  screen: string;
  taskKey: string;
  /** Null if the list could not be loaded with the page. */
  initial: ChecklistView | null;
}) {
  const ended = useEnded();
  const headingId = useId();
  const addId = useId();
  const editId = useId();
  const [items, setItems] = useState<ChecklistItemView[]>(
    initial?.items ?? [],
  );
  const [edit, setEdit] = useState(initial?.edit ?? false);
  const [loadFailed, setLoadFailed] = useState(initial === null);
  const [retrying, setRetrying] = useState(false);
  // What the screen shows ahead of the server.
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [removing, setRemoving] = useState<Record<string, true>>({});
  const [failures, setFailures] = useState<Record<string, Failure>>({});
  const [note, setNote] = useState<Note>(null);
  const [undo, setUndo] = useState<
    (RemovedItem & { error?: string }) | null
  >(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [text, setText] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [addFailed, setAddFailed] = useState(false);

  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const [focus, setFocus] = useState<Focus>(null);
  const panel = useRef<HTMLElement>(null);
  const addField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!focus || !panel.current) return;
    const target =
      focus.to === "add"
        ? addField.current
        : panel.current.querySelector<HTMLElement>(
            `[data-item="${focus.id}"] [data-focus="${focus.to}"]`,
          );
    if (target) {
      target.focus();
      setFocus(null);
    }
  }, [focus, items, editing]);

  useEffect(
    () => () => {
      if (undoTimer.current) clearTimeout(undoTimer.current);
    },
    [],
  );

  const shown = items
    .filter((item) => !removing[item.id])
    .map((item) =>
      Object.hasOwn(pending, item.id) ? { ...item, done: pending[item.id] } : item,
    );
  const progress = checklistProgress(shown);
  const words = progressWords(progress);
  const total = shown.length;
  const full = total >= CHECKLIST_MAX_ITEMS;

  function apply(view: ChecklistView) {
    setItems(view.items);
    setEdit(view.edit);
  }

  function clearUndo() {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = null;
    setUndo(null);
  }

  /** Every new change closes the Undo line and the last message. */
  function begin() {
    clearUndo();
    setNote(null);
  }

  function forget(id: string) {
    setFailures((all) =>
      Object.fromEntries(Object.entries(all).filter(([key]) => key !== id)),
    );
  }

  /** Null when it could not be saved; a refusal that ends access is told to the page. */
  async function send<R extends { status: string }>(call: () => Promise<R>) {
    try {
      const result = await call();
      if (result.status === "stale") {
        window.location.reload();
        return null;
      }
      if (result.status === "failed") return null;
      if (result.status === "denied") {
        ended("edit");
        return null;
      }
      // An open History tab reads its list again.
      if (result.status === "ok") window.dispatchEvent(new Event(HISTORY_CHANGED));
      return result as Exclude<R, { status: "stale" | "failed" | "denied" }>;
    } catch (error) {
      unstable_rethrow(error); // The redirect to sign in.
      return null;
    }
  }

  async function reload() {
    setRetrying(true);
    const result = await send(() => loadChecklist(screen, taskKey));
    setRetrying(false);
    if (result?.status === "ok") {
      apply(result.view);
      setLoadFailed(false);
    }
  }

  async function tick(item: ChecklistItemView, wanted: boolean) {
    begin();
    forget(item.id);
    setPending((all) => ({ ...all, [item.id]: wanted }));
    const result = await send(() =>
      tickChecklistItem(screen, taskKey, item.id, wanted),
    );
    setPending((all) =>
      Object.fromEntries(Object.entries(all).filter(([key]) => key !== item.id)),
    );
    if (!result) {
      setFailures((all) => ({
        ...all,
        [item.id]: {
          message: `Could not ${wanted ? "tick" : "untick"} this item. Nothing was changed.`,
          retry: () => void tick(item, wanted),
        },
      }));
      return;
    }
    if (result.status === "invalid") return;
    apply(result.view);
    if (result.status === "ok") {
      setNote({
        tone: "ok",
        text: `${wanted ? "Ticked" : "Unticked"}: ${item.text}. ${progressWords(checklistProgress(result.view.items))}.`,
      });
    } else {
      setNote({ tone: "error", text: "That item was removed by someone else." });
    }
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    if (adding) return;
    const checked = checkItemText(text);
    if (checked.status !== "ok") {
      setAddError(
        checked.status === "invalid" ? checked.error : NOT_SAVED,
      );
      return;
    }
    begin();
    setAdding(true);
    setAddFailed(false);
    const result = await send(() => addChecklistItem(screen, taskKey, text));
    setAdding(false);
    if (!result) {
      setAddFailed(true);
      setAddError(NOT_SAVED);
      return;
    }
    if (result.status === "invalid") {
      setAddError(result.error);
      return;
    }
    apply(result.view);
    if (result.status === "ok") {
      setText("");
      setAddError(null);
      setNote({
        tone: "ok",
        text: `Added: ${checked.value}. ${progressWords(checklistProgress(result.view.items))}.`,
      });
      setFocus({ to: "add" });
    } else {
      setNote({
        tone: "error",
        text: `${CHECKLIST_FULL_TITLE} ${CHECKLIST_FULL_TEXT}`,
      });
    }
  }

  function startEdit(item: ChecklistItemView) {
    clearUndo();
    setEditing(item.id);
    setEditText(item.text);
    setEditError(null);
    setFocus({ to: "edit", id: item.id });
  }

  function stopEdit(id: string) {
    setEditing(null);
    setEditError(null);
    setFocus({ to: "edit", id });
  }

  async function saveEdit(event: FormEvent, item: ChecklistItemView) {
    event.preventDefault();
    if (savingEdit) return;
    const checked = checkItemText(editText, EMPTY_TO_EDIT);
    if (checked.status !== "ok") {
      setEditError(checked.status === "invalid" ? checked.error : NOT_SAVED);
      return;
    }
    begin();
    setSavingEdit(true);
    const result = await send(() =>
      editChecklistItem(screen, taskKey, item.id, editText),
    );
    setSavingEdit(false);
    if (!result) {
      setEditError(NOT_SAVED);
      return;
    }
    if (result.status === "invalid") {
      setEditError(result.error);
      return;
    }
    apply(result.view);
    stopEdit(item.id);
    setNote(
      result.status === "ok"
        ? { tone: "ok", text: `Saved: ${checked.value}.` }
        : { tone: "error", text: "That item was removed by someone else." },
    );
  }

  async function remove(item: ChecklistItemView) {
    begin();
    forget(item.id);
    const at = shown.findIndex(({ id }) => id === item.id);
    const next = shown[at + 1];
    setRemoving((all) => ({ ...all, [item.id]: true }));
    const result = await send(() =>
      removeChecklistItem(screen, taskKey, item.id),
    );
    setRemoving((all) =>
      Object.fromEntries(
        Object.entries(all).filter(([key]) => key !== item.id),
      ) as Record<string, true>,
    );
    if (!result) {
      setFailures((all) => ({
        ...all,
        [item.id]: {
          message: "Could not remove this item. Nothing was changed.",
          retry: () => void remove(item),
        },
      }));
      return;
    }
    if (result.status === "invalid") return;
    apply(result.view);
    setFocus(next ? { to: "check", id: next.id } : { to: "add" });
    if (result.status === "ok" && result.removed) {
      setUndo(result.removed);
      undoTimer.current = setTimeout(() => setUndo(null), CHECKLIST_UNDO_MS);
    }
  }

  async function putBack(removed: RemovedItem) {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = null;
    const result = await send(() =>
      restoreChecklistItem(screen, taskKey, {
        text: removed.text,
        done: removed.done,
        position: removed.position,
      }),
    );
    if (!result || result.status === "invalid") {
      setUndo({ ...removed, error: NOT_SAVED });
      return;
    }
    apply(result.view);
    if (result.status === "gone") return;
    if (result.status === "full") {
      setUndo({
        ...removed,
        error: "The checklist is full, so that item could not be put back.",
      });
      return;
    }
    setUndo(null);
    setNote({
      tone: "ok",
      text: `Put back: ${removed.text}. ${progressWords(checklistProgress(result.view.items))}.`,
    });
    if (result.status === "ok" && result.added) {
      setFocus({ to: "check", id: result.added });
    }
  }

  const failed = Object.keys(failures).length;

  if (loadFailed && retrying) return <ChecklistLoading />;
  if (loadFailed) {
    return (
      <section className="panel cl" aria-labelledby={headingId}>
        <div className="clhead">
          <h2 id={headingId}>Checklist</h2>
        </div>
        <div className="alert alert-danger" role="alert">
          <strong>We could not load the checklist.</strong> Check your
          connection and try again. The rest of the task is not affected.
          <div className="actions">
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => void reload()}
            >
              Retry
            </button>
          </div>
        </div>
      </section>
    );
  }

  const length = characters(cleanItemText(text));
  const addTooLong = length > CHECKLIST_TEXT_MAX;
  const addMessage = addTooLong ? tooLong(length) : addError;
  const hint = spaceLeftHint(total);

  return (
    <section
      className="panel cl"
      aria-labelledby={headingId}
      aria-busy={adding || undefined}
      ref={panel}
    >
      <div className="clhead">
        <h2 id={headingId}>Checklist</h2>
        {words && (
          <span className={progress.all ? "clsum all" : "clsum"}>
            {progress.all && <Icon path={CHECK_PATH} width={3} />}
            {words}
          </span>
        )}
      </div>
      {failed > 0 && (
        <div className="alert alert-danger" role="alert">
          <strong>
            {failed === 1
              ? "1 change was not saved."
              : `${failed} changes were not saved.`}
          </strong>{" "}
          Check your connection, then try again.
        </div>
      )}
      {total > 0 && (
        <div
          className="clbar"
          role="progressbar"
          aria-label="Checklist progress"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={progress.done}
        >
          <span style={{ width: `${progress.percent}%` }} />
        </div>
      )}
      {total === 0 && (
        <p className="muted">
          {edit
            ? "No checklist yet. Add the steps this task needs and tick them off as you go."
            : "No checklist yet."}
        </p>
      )}
      {total > 0 && (
        <ul className={edit ? "cklist" : "cklist ro"}>
          {shown.map((item) => {
            const failure = failures[item.id];
            const saving = Object.hasOwn(pending, item.id);
            if (!edit) {
              return (
                <li
                  key={item.id}
                  className={item.done ? "cli done ro" : "cli ro"}
                >
                  <div className="clcheck">
                    <span
                      className={item.done ? "mark on" : "mark"}
                      aria-hidden="true"
                    >
                      {item.done && <Icon path={CHECK_PATH} width={3} />}
                    </span>
                    <span className="cltext">
                      <span className="sr">
                        {item.done ? "Done: " : "Not done: "}
                      </span>
                      {item.text}
                    </span>
                  </div>
                </li>
              );
            }
            if (editing === item.id) {
              const editLength = characters(cleanItemText(editText));
              const over = editLength > CHECKLIST_TEXT_MAX;
              const message = over ? tooLong(editLength) : editError;
              return (
                <li key={item.id} className="cli editing" data-item={item.id}>
                  <form
                    className="editrow"
                    noValidate
                    onSubmit={(event) => void saveEdit(event, item)}
                  >
                    <div className="fld">
                      <label className="sr" htmlFor={`${editId}-${item.id}`}>
                        Item text
                      </label>
                      <input
                        id={`${editId}-${item.id}`}
                        type="text"
                        autoComplete="off"
                        value={editText}
                        data-focus="edit"
                        aria-invalid={message ? true : undefined}
                        aria-describedby={
                          message ? `${editId}-${item.id}-e` : undefined
                        }
                        readOnly={savingEdit}
                        onChange={(event) => {
                          setEditText(event.target.value);
                          setEditError(null);
                        }}
                        onKeyDown={(event: KeyboardEvent) => {
                          if (event.key === "Escape") {
                            event.preventDefault();
                            stopEdit(item.id);
                          }
                        }}
                      />
                      {message || editLength >= CHECKLIST_COUNTER_FROM ? (
                        <div className="fldfoot">
                          {message && (
                            <p
                              className="error-text"
                              id={`${editId}-${item.id}-e`}
                              role="alert"
                            >
                              {message}
                            </p>
                          )}
                          {editLength >= CHECKLIST_COUNTER_FROM && (
                            <span className={over ? "cnt over" : "cnt"}>
                              {editLength} of {CHECKLIST_TEXT_MAX}
                            </span>
                          )}
                        </div>
                      ) : (
                        <p className="hint" style={{ marginTop: 4 }}>
                          Enter saves. Esc cancels.
                        </p>
                      )}
                    </div>
                    <div className="editact">
                      <button
                        className="btn btn-primary"
                        type="submit"
                        disabled={savingEdit}
                        aria-disabled={over || undefined}
                      >
                        {savingEdit ? "Saving..." : "Save"}
                      </button>
                      <button
                        className="btn btn-secondary"
                        type="button"
                        onClick={() => stopEdit(item.id)}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                </li>
              );
            }
            return (
              <li
                key={item.id}
                data-item={item.id}
                aria-busy={saving || undefined}
                className={
                  "cli" +
                  (item.done ? " done" : "") +
                  (saving ? " pending" : "") +
                  (failure ? " failed" : "")
                }
              >
                <label className="clcheck">
                  <input
                    type="checkbox"
                    checked={item.done}
                    data-focus="check"
                    onChange={(event) => {
                      if (saving) return;
                      void tick(item, event.target.checked);
                    }}
                  />
                  <span className="cltext">{item.text}</span>
                </label>
                <span className="clact">
                  <button
                    type="button"
                    className="ib"
                    data-focus="edit"
                    aria-label={`Edit: ${short(item.text)}`}
                    onClick={() => startEdit(item)}
                  >
                    <Icon path={EDIT_PATH} />
                  </button>
                  <button
                    type="button"
                    className="ib rm"
                    aria-label={`Remove: ${short(item.text)}`}
                    onClick={() => void remove(item)}
                  >
                    <Icon path={TRASH_PATH} />
                  </button>
                </span>
                {saving && (
                  <p className="rowmsg busy">
                    <span className="spinner" aria-hidden="true" />
                    Saving...
                  </p>
                )}
                {failure && (
                  <p className="rowmsg err" role="alert">
                    {failure.message}{" "}
                    <button
                      type="button"
                      className="btn btn-secondary btn-small"
                      onClick={failure.retry}
                    >
                      Try again
                    </button>
                    <button
                      type="button"
                      className="linkbtn"
                      onClick={() => forget(item.id)}
                    >
                      Dismiss
                    </button>
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {edit && !full && (
        <form className="cladd" noValidate onSubmit={(event) => void add(event)}>
          <div className="fld">
            <label className="sr" htmlFor={addId}>
              Add a checklist item
            </label>
            <input
              id={addId}
              ref={addField}
              type="text"
              autoComplete="off"
              placeholder={
                total === 0
                  ? "Add a step, for example Send the draft to Acme"
                  : "Add a step"
              }
              value={text}
              readOnly={adding}
              aria-invalid={addMessage ? true : undefined}
              aria-describedby={addMessage ? `${addId}-e` : undefined}
              onChange={(event) => {
                setText(event.target.value);
                setAddError(null);
                setAddFailed(false);
              }}
            />
            {(addMessage || length >= CHECKLIST_COUNTER_FROM) && (
              <div className="fldfoot">
                {addMessage && (
                  <p className="error-text" id={`${addId}-e`} role="alert">
                    {addMessage}
                  </p>
                )}
                {length >= CHECKLIST_COUNTER_FROM && (
                  <span className={addTooLong ? "cnt over" : "cnt"}>
                    {length} of {CHECKLIST_TEXT_MAX}
                  </span>
                )}
              </div>
            )}
          </div>
          <button
            className="btn btn-secondary"
            type="submit"
            disabled={adding}
            aria-disabled={addTooLong || undefined}
          >
            {adding ? (
              <>
                <span className="spinner" aria-hidden="true" />
                Adding...
              </>
            ) : addFailed ? (
              "Try again"
            ) : (
              "Add item"
            )}
          </button>
        </form>
      )}
      {edit && total === 0 && !addMessage && length < CHECKLIST_COUNTER_FROM && (
        <p className="hint">
          Up to {CHECKLIST_MAX_ITEMS} items of {CHECKLIST_TEXT_MAX} characters.
          Press Enter to add.
        </p>
      )}
      {edit && hint && !full && <p className="hint">{hint}</p>}
      {edit && full && (
        <p className="full" role="status">
          <strong>{CHECKLIST_FULL_TITLE}</strong> {CHECKLIST_FULL_TEXT}
        </p>
      )}
      {!edit && total > 0 && (
        <p className="hint">
          You can see this checklist but not change it. Ask the task owner or a
          Manager.
        </p>
      )}
      {undo ? (
        <div className="ok status undo" role="status">
          <span>
            Removed: <strong>{undo.text}</strong>
          </span>
          <button
            type="button"
            className="linkbtn"
            data-focus="undo"
            onClick={() => void putBack(undo)}
          >
            Undo
          </button>
          {undo.error && (
            <span className="error-text" role="alert">
              {undo.error}
            </span>
          )}
        </div>
      ) : (
        note && (
          <p
            className={note.tone === "ok" ? "ok status" : "error-text status"}
            role={note.tone === "ok" ? "status" : "alert"}
          >
            {note.text}
          </p>
        )
      )}
    </section>
  );
}
