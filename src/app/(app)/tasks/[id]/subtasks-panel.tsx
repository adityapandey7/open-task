"use client";

// The Subtasks panel under the checklist (E08 S64 mockup). A subtask is a real
// task: every row has its own owner, status and due date. Adding saves at once
// and keeps what was typed if it fails; a row's status change shows the old
// status again if it fails. The server checks every rule again.
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  parentInternalLine,
  stillOpenLine,
  subtaskProgress,
  subtaskWords,
} from "@/lib/subtasks";
import type { TaskErrors } from "@/lib/task";
import type { SubtaskRow, SubtasksView } from "@/server/work/subtasks";
import { StatusMenu } from "../../_components/status-menu";
import { useFocusNext } from "../../_components/use-focus-next";
import { StatusPill } from "../pill";
import {
  addSubtask,
  loadSubtasks,
  setTaskStatus,
} from "./actions";
import { useEnded } from "./gate";

const NOT_SAVED = "We could not save that. Please try again.";

/** What shows while the subtasks load apart from the page. */
export function SubtasksLoading() {
  return (
    <section
      className="panel sp"
      aria-labelledby="sp-loading"
      aria-busy="true"
    >
      <div className="sechead">
        <h2 id="sp-loading">Subtasks</h2>
        <button
          type="button"
          className="btn btn-secondary btn-small"
          aria-disabled="true"
        >
          Add subtask
        </button>
      </div>
      <div aria-hidden="true">
        {["70%", "55%"].map((width) => (
          <span
            className="skel"
            key={width}
            style={{ height: 32, width, margin: "0 0 8px" }}
          />
        ))}
      </div>
      <p className="hint" role="status">
        Loading subtasks...
      </p>
    </section>
  );
}

/** The warning triangle at the start of an error or warning banner. */
export const Warn = () => (
  <svg className="aico" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3 2 20h20L12 3ZM12 10v4M12 17.5v.5" />
  </svg>
);

const Icon = ({ path }: { path: string }) => (
  <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
    <path d={path} />
  </svg>
);
const PLUS = "M12 5v14M5 12h14";
const LOCK = "M5 11h14v9H5zM8 11V8a4 4 0 0 1 8 0v3";
const ALERT = "M12 3 2 20h20L12 3ZM12 10v4M12 17.5v.5";
const INFO = "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 11v5M12 8v.5";
const CHECK = "m5 12.5 4.5 4.5L19 7";

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

interface Fields {
  title: string;
  ownerId: string;
  statusId: string;
  dueDate: string;
  visibility: "INTERNAL" | "SHARED";
}

type RowNote = { saving?: boolean; error?: { text: string; retry: () => void } };

export function SubtasksPanel({
  screen,
  taskKey,
  initial,
}: {
  screen: string;
  taskKey: string;
  /** Null if the subtasks could not be loaded with the page. */
  initial: SubtasksView | null;
}) {
  const ended = useEnded();
  const headingId = useId();
  const hintId = useId();
  const formId = useId();
  const radioName = useId();
  const sharedWhyId = useId();
  // What this panel changed itself, until the refreshed page brings its own.
  const [local, setLocal] = useState<{
    from: SubtasksView | null;
    view: SubtasksView;
  } | null>(null);
  const view = local && local.from === initial ? local.view : initial;
  const setView = (next: SubtasksView) =>
    setLocal({ from: initial, view: next });

  const [retrying, setRetrying] = useState(false);
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState<Fields>({
    title: "",
    ownerId: "",
    statusId: "",
    dueDate: "",
    visibility: "INTERNAL",
  });
  const [errors, setErrors] = useState<TaskErrors>({});
  const [adding, setAdding] = useState(false);
  const [addFailed, setAddFailed] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [rows, setRows] = useState<Record<string, RowNote>>({});
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const failedAlert = useRef<HTMLDivElement>(null);
  const summary = useRef<HTMLDivElement>(null);

  useEffect(
    () => () => {
      if (flashTimer.current) clearTimeout(flashTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (open) titleField.current?.focus();
  }, [open]);
  useEffect(() => {
    if (addFailed) failedAlert.current?.focus();
  }, [addFailed]);
  const focusNext = useFocusNext();
  /** Back to Add subtask once the form is gone. */
  const focusAdd = () => focusNext(() => addButton.current);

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
      return result as Exclude<R, { status: "stale" | "failed" | "denied" }>;
    } catch (error) {
      unstable_rethrow(error); // The redirect to sign in.
      return null;
    }
  }

  async function reload() {
    setRetrying(true);
    const result = await send(() => loadSubtasks(screen, taskKey));
    setRetrying(false);
    if (result?.status === "ok") setView(result.view);
  }

  if (view === null) {
    // Retry shows the loading state again until the answer comes.
    if (retrying) return <SubtasksLoading />;
    return (
      <section className="panel sp" aria-labelledby={headingId}>
        <div className="sechead">
          <h2 id={headingId}>Subtasks</h2>
        </div>
        <div className="alert alert-danger" role="alert">
          <Warn />
          <strong>Couldn&apos;t load the subtasks.</strong> The rest of the
          task is fine.
          <div className="actions">
            <button
              type="button"
              className="btn btn-secondary btn-small"
              disabled={retrying}
              onClick={() => void reload()}
            >
              {retrying ? "Trying…" : "Try again"}
            </button>
          </div>
        </div>
      </section>
    );
  }

  // A subtask has no subtasks of its own (one level only).
  if (view.parentKey) {
    return (
      <section className="panel sp" aria-labelledby={headingId}>
        <div className="sechead">
          <h2 id={headingId}>Subtasks</h2>
        </div>
        <p className="rulesnote" style={{ margin: 0 }}>
          <Icon path={INFO} />
          <span>
            This is already a subtask of{" "}
            <Link href={`/tasks/${view.parentKey}`}>{view.parentKey}</Link>, and
            subtasks can&apos;t have their own subtasks. Add the work to{" "}
            {view.parentKey} instead.
          </span>
        </p>
      </section>
    );
  }

  const form = view.form;
  const progress = subtaskProgress(
    view.items.map((item) => ({ done: item.status.category === "DONE" })),
  );
  const words = subtaskWords(progress);
  const progressId = `${headingId}-progress`;

  function startAdding() {
    if (!form || adding) return;
    setToast(null);
    setErrors({});
    setAddFailed(false);
    setFields({
      title: "",
      ownerId: form.owners[0]?.id ?? "",
      statusId: form.defaultStatusId,
      dueDate: "",
      visibility: "INTERNAL",
    });
    setOpen(true);
  }

  function stopAdding() {
    if (adding) return;
    setOpen(false);
    setErrors({});
    setAddFailed(false);
    focusAdd();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (adding || !view) return;
    const found: TaskErrors = {};
    if (fields.title.trim() === "") found.title = "Enter a title for the subtask.";
    if (fields.ownerId === "") found.ownerId = "Choose one owner.";
    setErrors(found);
    setAddFailed(false);
    if (Object.keys(found).length > 0) {
      focusNext(() => summary.current);
      return;
    }
    setAdding(true);
    const result = await send(() =>
      addSubtask(screen, taskKey, {
        title: fields.title,
        ownerId: fields.ownerId,
        statusId: fields.statusId,
        dueDate: fields.dueDate,
        visibility: fields.visibility,
      }),
    );
    setAdding(false);
    if (!result) {
      setAddFailed(true);
      return;
    }
    if (result.status === "is-subtask") {
      void reload();
      return;
    }
    if (result.status === "invalid") {
      setErrors(result.errors);
      focusNext(() => summary.current);
      return;
    }
    setView(result.view);
    setOpen(false);
    setErrors({});
    setToast(`Subtask ${result.key} added to ${taskKey}`);
    setFlash(result.key);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 4000);
    focusAdd();
  }

  function note(key: string, next: RowNote | null) {
    setRows((all) => {
      const rest = { ...all };
      if (next) rest[key] = next;
      else delete rest[key];
      return rest;
    });
  }

  async function changeStatus(row: SubtaskRow, statusId: string) {
    const to = view?.choices.find((choice) => choice.id === statusId);
    if (!to) return;
    note(row.key, { saving: true });
    const result = await send(() =>
      setTaskStatus(screen, row.key, statusId, row.version),
    );
    if (!result) {
      note(row.key, {
        error: {
          text: `Couldn't change status to ${to.name}. It is still ${row.status.name}.`,
          retry: () => void changeStatus(row, statusId),
        },
      });
      return;
    }
    note(row.key, null);
    if (result.status === "ok") {
      await reload();
      return;
    }
    const text =
      result.status === "changed"
        ? `${row.key} changed. Showing the latest.`
        : result.status === "needs-deliverable"
          ? "Add a deliverable first."
          : result.status === "review-pending"
            ? "Waiting for a reviewer."
            : `Couldn't change status to ${to.name}. It is still ${row.status.name}.`;
    note(row.key, {
      error: { text, retry: () => void changeStatus(row, statusId) },
    });
    if (result.status === "changed") await reload();
  }

  /** A field changed: it is its own problem no more, and the summary follows. */
  function change(patch: Partial<Fields>, key: keyof TaskErrors) {
    setFields((now) => ({ ...now, ...patch }));
    setErrors((now) =>
      key in now
        ? (Object.fromEntries(
            Object.entries(now).filter(([name]) => name !== key),
          ) as TaskErrors)
        : now,
    );
  }

  const fixCount = Object.keys(errors).length;
  const sharedBlocked = form?.parentVisibility === "INTERNAL";

  return (
    <section className="panel sp" aria-labelledby={headingId}>
      {toast && (
        <p className="toast" role="status">
          <Icon path={CHECK} />
          {toast}
        </p>
      )}
      <div className="sechead">
        <h2 id={headingId}>
          Subtasks{" "}
          <span className="count">
            {view.total === 0 && !adding ? "None yet" : view.total + (adding ? 1 : 0)}
          </span>
        </h2>
        {view.canAdd && !(view.total === 0 && !open) ? (
          <button
            ref={addButton}
            type="button"
            className="btn btn-secondary btn-small"
            aria-label="Add subtask"
            aria-disabled={open || adding ? true : undefined}
            onClick={() => {
              if (!open) startAdding();
            }}
          >
            <Icon path={PLUS} />
            <span className="wide">Add subtask</span>
            <span className="narrow" aria-hidden="true">
              Add
            </span>
          </button>
        ) : (
          !view.canAdd && (
            <button
              type="button"
              className="btn btn-secondary btn-small"
              aria-label="Add subtask"
              aria-disabled="true"
              aria-describedby={hintId}
            >
              <Icon path={LOCK} />
              <span className="wide">Add subtask</span>
              <span className="narrow" aria-hidden="true">
                Add
              </span>
            </button>
          )
        )}
      </div>
      {!view.canAdd && (
        <p className="hint" id={hintId}>
          You can view these subtasks but not change them. Ask the task owner (
          {view.ownerName}), a Manager or an Admin to add or edit subtasks.
        </p>
      )}
      {view.openWhileDone > 0 && (
        <div className="alert alert-warning stillopen" role="status">
          <Warn />
          {stillOpenLine(view.openWhileDone)}
        </div>
      )}
      {view.total > 0 && words && (
        <div className="prog">
          <span id={progressId}>{words}</span>
          <div
            className="bar"
            role="progressbar"
            aria-labelledby={progressId}
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={progress.done}
          >
            <i style={{ width: `${progress.percent}%` }} />
          </div>
        </div>
      )}
      {view.total === 0 && !open && (
        <div className="emptybox">
          <h3>No subtasks</h3>
          <p>
            Split this task between people. Each subtask has its own owner,
            status and due date
            {form?.client ? `, and stays with ${form.client}` : ""}.
          </p>
          {view.canAdd && (
            <button
              ref={addButton}
              type="button"
              className="btn btn-primary"
              onClick={startAdding}
            >
              <Icon path={PLUS} />
              Add subtask
            </button>
          )}
        </div>
      )}
      {(view.total > 0 || (adding && open)) && (
        <ul className="subs" aria-label="Subtasks">
          {view.items.map((row) => (
            <SubtaskItem
              key={row.key}
              row={row}
              view={view}
              note={rows[row.key]}
              flash={flash === row.key}
              onChoose={(statusId) => void changeStatus(row, statusId)}
            />
          ))}
          {adding && (
            <li className="subrow saving" aria-busy="true">
              <div className="c-main">
                <span className="subtitle">{fields.title.trim()}</span>
                <div className="subline">
                  <span className="tid">New</span>
                  <span className="tag">
                    {fields.visibility === "SHARED" ? "Shared" : "Internal"}
                  </span>
                </div>
              </div>
              <div className="c-owner owner">
                <span className="ownav">
                  {initials(
                    form?.owners
                      .find((one) => one.id === fields.ownerId)
                      ?.label.replace(" (you)", "") ?? "",
                  )}
                </span>
                <span>
                  {form?.owners
                    .find((one) => one.id === fields.ownerId)
                    ?.label.replace(" (you)", "")}
                </span>
              </div>
              <div className="c-due dcell">{fields.dueDate || "No date"}</div>
              <div className="c-status">
                <span className="pill">
                  {form?.statuses.find((one) => one.id === fields.statusId)
                    ?.name ?? "To do"}
                </span>
              </div>
              <p className="rowmsg">
                <span className="spinner dark" aria-hidden="true" />
                Adding...
              </p>
            </li>
          )}
        </ul>
      )}
      {view.total > 0 && (
        <p className="rulesnote">
          <Icon path={INFO} />
          Subtasks can&apos;t have their own subtasks. They share the client of{" "}
          {taskKey}.
        </p>
      )}
      {open && form && (
        <form
          className="subform"
          aria-labelledby={formId}
          noValidate
          onSubmit={(event) => void submit(event)}
        >
          <h3 id={formId}>New subtask of {taskKey}</h3>
          {addFailed && (
            <div
              className="alert alert-danger"
              role="alert"
              tabIndex={-1}
              ref={failedAlert}
            >
              <Warn />
              <strong>The subtask was not added.</strong> We couldn&apos;t reach
              the server. Your details are still here.
              <div className="actions">
                <button type="submit" className="btn btn-secondary btn-small">
                  Retry
                </button>
              </div>
            </div>
          )}
          {fixCount > 0 && (
            <div
              className="alert alert-danger"
              role="alert"
              tabIndex={-1}
              ref={summary}
            >
              <Warn />
              Fix {fixCount} {fixCount === 1 ? "thing" : "things"} before adding
              this subtask.
            </div>
          )}
          <p className="inherit">
            <span>
              Parent{" "}
              <strong>
                {taskKey} {form.parentTitle}
              </strong>
            </span>
            {form.client && (
              <span>
                Client <strong>{form.client}</strong>
              </span>
            )}
            {sharedBlocked && (
              <span>
                Parent visibility <strong>Internal</strong>
              </span>
            )}
          </p>
          <fieldset disabled={adding} style={{ margin: 0 }}>
            <div className="field">
              <label htmlFor={`${formId}-title`}>Title</label>
              <input
                id={`${formId}-title`}
                ref={titleField}
                type="text"
                value={fields.title}
                maxLength={200}
                autoComplete="off"
                placeholder="e.g. Draft welcome email sequence"
                aria-invalid={errors.title ? true : undefined}
                aria-describedby={errors.title ? `${formId}-title-error` : undefined}
                onChange={(event) =>
                  change({ title: event.target.value }, "title")
                }
              />
              {errors.title && (
                <p className="error-text" id={`${formId}-title-error`}>
                  <Icon path={ALERT} />
                  {errors.title}
                </p>
              )}
            </div>
            <div className="two">
              <div className="field">
                <label htmlFor={`${formId}-owner`}>Owner</label>
                <select
                  id={`${formId}-owner`}
                  value={fields.ownerId}
                  aria-invalid={errors.ownerId ? true : undefined}
                  aria-describedby={
                    errors.ownerId ? `${formId}-owner-error` : undefined
                  }
                  onChange={(event) =>
                    change({ ownerId: event.target.value }, "ownerId")
                  }
                >
                  {fields.ownerId === "" && (
                    <option value="">Choose an owner</option>
                  )}
                  {form.owners.map((owner) => (
                    <option key={owner.id} value={owner.id}>
                      {owner.label}
                    </option>
                  ))}
                </select>
                {errors.ownerId && (
                  <p className="error-text" id={`${formId}-owner-error`}>
                    <Icon path={ALERT} />
                    {errors.ownerId}
                  </p>
                )}
              </div>
              <div className="field">
                <label htmlFor={`${formId}-status`}>Status</label>
                <select
                  id={`${formId}-status`}
                  value={fields.statusId}
                  aria-invalid={errors.statusId ? true : undefined}
                  onChange={(event) =>
                    change({ statusId: event.target.value }, "statusId")
                  }
                >
                  {form.statuses.map((status) => (
                    <option key={status.id} value={status.id}>
                      {status.name}
                    </option>
                  ))}
                </select>
                {errors.statusId && (
                  <p className="error-text">
                    <Icon path={ALERT} />
                    {errors.statusId}
                  </p>
                )}
              </div>
            </div>
            <div className="two">
              <div className="field">
                <label htmlFor={`${formId}-due`}>
                  Due date{" "}
                  <span className="muted" style={{ fontWeight: 400 }}>
                    (optional)
                  </span>
                </label>
                <input
                  id={`${formId}-due`}
                  type="date"
                  value={fields.dueDate}
                  aria-invalid={errors.dueDate ? true : undefined}
                  onChange={(event) =>
                    change({ dueDate: event.target.value }, "dueDate")
                  }
                />
                {errors.dueDate && (
                  <p className="error-text">
                    <Icon path={ALERT} />
                    {errors.dueDate}
                  </p>
                )}
              </div>
              <div />
            </div>
            <fieldset>
              <legend>Who can see it</legend>
              <label
                className={
                  fields.visibility === "INTERNAL" ? "choice on" : "choice"
                }
              >
                <input
                  type="radio"
                  name={radioName}
                  checked={fields.visibility === "INTERNAL"}
                  onChange={() => change({ visibility: "INTERNAL" }, "visibility")}
                />
                <span>
                  Internal only
                  <span>Your team only. The client does not see it.</span>
                </span>
              </label>
              <label
                className={
                  sharedBlocked
                    ? "choice off"
                    : fields.visibility === "SHARED"
                      ? "choice on"
                      : "choice"
                }
              >
                <input
                  type="radio"
                  name={radioName}
                  checked={fields.visibility === "SHARED"}
                  disabled={sharedBlocked}
                  aria-describedby={sharedBlocked ? sharedWhyId : undefined}
                  onChange={() => change({ visibility: "SHARED" }, "visibility")}
                />
                <span>
                  Shared with client
                  <span id={sharedWhyId}>
                    {sharedBlocked
                      ? parentInternalLine(taskKey)
                      : "Visible on the client's task page. Notifies like any shared task."}
                  </span>
                </span>
              </label>
              {errors.visibility && (
                <p className="error-text">
                  <Icon path={ALERT} />
                  {errors.visibility}
                </p>
              )}
            </fieldset>
          </fieldset>
          <div className="formfoot">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={adding}
            >
              {adding && <span className="spinner" aria-hidden="true" />}
              {adding ? "Adding..." : "Add subtask"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              aria-disabled={adding ? true : undefined}
              onClick={stopAdding}
            >
              Cancel
            </button>
          </div>
          {adding && (
            <p className="sr" role="status">
              Adding subtask
            </p>
          )}
        </form>
      )}
      {adding && !open && <p className="sr">{NOT_SAVED}</p>}
    </section>
  );
}

function SubtaskItem({
  row,
  view,
  note,
  flash,
  onChoose,
}: {
  row: SubtaskRow;
  view: SubtasksView;
  note: RowNote | undefined;
  flash: boolean;
  onChoose: (statusId: string) => void;
}) {
  const done = row.status.category === "DONE";
  const classes = ["subrow"];
  if (done) classes.push("done");
  if (flash) classes.push("flash");
  if (note?.saving) classes.push("saving");
  if (note?.error) classes.push("err");
  return (
    <li className={classes.join(" ")} data-key={row.key}>
      <div className="c-main">
        <Link className="subtitle" href={`/tasks/${row.key}`}>
          {row.title}
        </Link>
        <div className="subline">
          <span className="tid">{row.key}</span>
          <span className={row.visibility === "SHARED" ? "tag shared" : "tag"}>
            {row.visibility === "SHARED" ? "Shared" : "Internal"}
          </span>
          {flash && <span className="tag new">Just added</span>}
        </div>
      </div>
      <div className="c-owner owner">
        <span className={row.ownerDeactivated ? "ownav gone" : "ownav"} aria-hidden="true">
          {initials(row.owner)}
        </span>
        <span>
          {row.owner}
          {row.ownerDeactivated && (
            <>
              {" "}
              <span className="muted">(deactivated)</span>
            </>
          )}
        </span>
      </div>
      <div className="c-due dcell">
        {row.due ? (
          row.overdue ? (
            <>
              <span className="urgent">Overdue</span>
              <small>{row.due}</small>
            </>
          ) : (
            <>
              {row.due}
              {row.doneOn && <small>Done {row.doneOn}</small>}
            </>
          )
        ) : (
          <>
            <span className="muted">No date</span>
            {row.doneOn && <small>Done {row.doneOn}</small>}
          </>
        )}
      </div>
      <div className="c-status">
        {row.canChange && view.choices.length > 0 ? (
          <StatusMenu
            taskKey={row.key}
            current={row.status}
            choices={view.choices}
            hasDeliverable
            waitingForReviewer={false}
            saving={!!note?.saving}
            onChoose={onChoose}
          />
        ) : (
          <StatusPill status={row.status} />
        )}
      </div>
      {row.ownerDeactivated && !done && (
        <p className="rowmsg warn">
          <Icon path={ALERT} />
          Owner deactivated. Nobody is working on this.
          {row.canReassign && (
            <Link
              className="btn btn-secondary btn-small"
              href={`/tasks/${row.key}/edit`}
            >
              Reassign
            </Link>
          )}
        </p>
      )}
      {note?.error && (
        <p className="rowmsg bad" role="alert">
          <Icon path={ALERT} />
          {note.error.text}
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={note.error.retry}
          >
            Retry
          </button>
        </p>
      )}
    </li>
  );
}
