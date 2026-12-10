"use client";

// Editing a task (S16 mockup): everything for an Admin or the client's Manager,
// status and dates for the owner.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import {
  checkTaskEdit,
  EDITABLE_FIELDS,
  PRIORITIES,
  PRIORITY_LABELS,
  VISIBILITY_LABELS,
  type EditableField,
  type TaskEditInput,
  type TaskErrors,
} from "@/lib/task";
import type { TaskEditForm } from "@/server/work/tasks";
import { Busy } from "../../../../_components/ui";
import { useAction } from "../../../people/use-action";
import { updateTask } from "../../actions";
import { Field, fieldId, Fixed } from "../../field";

/** What the person has typed, and what they were looking at when they began. */
interface Draft {
  version: number;
  original: TaskEditForm["values"];
  values: TaskEditForm["values"];
}

const PROBLEMS = {
  choice: ["Your changes were not saved.", "Check the highlighted choice."],
  failed: ["We could not save your changes.", "Please try again."],
  conflict: [
    "Your changes were not saved.",
    "This task was changed while you were editing it. Load the latest version, then make your changes again.",
  ],
  "not-allowed": [
    "Your changes were not saved.",
    "Your role no longer lets you change all of this. Reload the page.",
  ],
} as const;

const PROGRESS_FIELDS: EditableField[] = ["statusId", "startDate", "dueDate"];

export function EditForm({
  viewer,
  task,
}: {
  viewer: { id: string; name: string };
  task: TaskEditForm;
}) {
  const router = useRouter();
  const { busy: saving, run } = useAction();
  // Null until something is typed: until then the newest values show. From then
  // on the version stays, so that a newer one is noticed on saving.
  const [draft, setDraft] = useState<Draft | null>(null);
  // A new object for each attempt, so that focus moves each time.
  const [errors, setErrors] = useState<TaskErrors>({});
  const [problem, setProblem] = useState<keyof typeof PROBLEMS | null>(null);
  const [lost, setLost] = useState(false);
  // Until the task's page has taken over: no second submit.
  const [saved, setSaved] = useState(false);
  const busy = saving || saved;
  const { version, original, values } = draft ?? {
    version: task.version,
    original: task.values,
    values: task.values,
  };
  const details = task.mode === "details";
  const back = `/tasks/${task.key}`;

  // The page is kept while another is shown; come back to the saved values.
  useEffect(
    () => () => {
      setDraft(null);
      setErrors({});
      setProblem(null);
      setLost(false);
      setSaved(false);
    },
    [],
  );

  useEffect(() => {
    const first = EDITABLE_FIELDS.find((field) => errors[field]);
    if (first) document.getElementById(fieldId(first))?.focus();
  }, [errors]);

  const set = (field: EditableField, value: string) =>
    setDraft({ version, original, values: { ...values, [field]: value } });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setProblem(null);
    const sent: TaskEditInput = Object.fromEntries(
      (details ? EDITABLE_FIELDS : PROGRESS_FIELDS).map((field) => [
        field,
        values[field],
      ]),
    );
    const check = checkTaskEdit(sent);
    const found: TaskErrors =
      check.status === "invalid" ? { ...check.errors } : {};
    // A half-typed date reads as empty, and must not be saved as none.
    for (const field of ["startDate", "dueDate"] as const) {
      const input = event.currentTarget.elements.namedItem(field);
      if ((input as HTMLInputElement).validity.badInput) {
        found[field] = "Enter a valid date.";
      }
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    void run(
      () => updateTask(viewer.id, task.key, version, sent),
      (result) => {
        if (result.status === "denied") return setLost(true);
        if (result.status === "invalid") {
          setErrors(result.errors);
          return setProblem("choice");
        }
        if (result.status !== "ok") return setProblem(result.status);
        setSaved(true);
        router.push(`${back}?saved=1`);
      },
      () => setProblem("failed"),
    );
  }

  if (lost) {
    return (
      <>
        <div className="alert alert-danger" role="alert">
          <strong>Your changes were not saved.</strong>{" "}
          {details
            ? "You no longer have access to this task."
            : "This task is no longer assigned to you."}
        </div>
        <div className="actions">
          <Link className="btn btn-primary" href="/tasks">
            Go to Tasks
          </Link>
        </div>
      </>
    );
  }

  const reassigned = values.ownerId !== original.ownerId;
  const where = [task.client, task.project].filter(Boolean).join(" / ");

  const status = (
    <Field field="statusId" label="Status" error={errors.statusId}>
      {(attributes) => (
        <select
          {...attributes}
          value={values.statusId}
          onChange={(event) => set("statusId", event.target.value)}
        >
          {task.statuses.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );

  return (
    <>
      <p className="crumb">
        <Link href="/tasks">Tasks</Link> / <Link href={back}>{task.key}</Link>
      </p>
      <div className="phead">
        <div>
          <h1>{details ? "Edit task" : "Update status and dates"}</h1>
          <p>
            <span className="tid">{task.key}</span>{" "}
            {details ? where && `in ${where}` : task.title}
          </p>
        </div>
      </div>
      <form className="form" noValidate onSubmit={submit}>
        {problem && !busy && (
          <div className="alert alert-danger" role="alert">
            <strong>{PROBLEMS[problem][0]}</strong> {PROBLEMS[problem][1]}
            {problem === "conflict" && (
              <div className="actions">
                {/* Brings the message into view from the foot of the form. */}
                <button
                  className="btn btn-secondary"
                  type="button"
                  autoFocus
                  onClick={() => window.location.reload()}
                >
                  Load the latest version
                </button>
              </div>
            )}
          </div>
        )}
        {details && (
          <>
            <Field field="title" label="Title" error={errors.title}>
              {(attributes) => (
                <input
                  {...attributes}
                  type="text"
                  autoComplete="off"
                  value={values.title}
                  readOnly={busy}
                  onChange={(event) => set("title", event.target.value)}
                />
              )}
            </Field>
            <Field
              field="description"
              label="Description"
              optional
              error={errors.description}
            >
              {(attributes) => (
                <textarea
                  {...attributes}
                  value={values.description}
                  readOnly={busy}
                  onChange={(event) => set("description", event.target.value)}
                />
              )}
            </Field>
          </>
        )}
        {details ? (
          <>
            <div className="two">
              <Field field="ownerId" label="Owner" error={errors.ownerId}>
                {(attributes) => (
                  <select
                    {...attributes}
                    value={values.ownerId}
                    onChange={(event) => set("ownerId", event.target.value)}
                  >
                    {task.owners.map((owner) => (
                      <option key={owner.id} value={owner.id}>
                        {owner.label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              {status}
            </div>
            <div className="two">
              <Field field="priority" label="Priority" error={errors.priority}>
                {(attributes) => (
                  <select
                    {...attributes}
                    value={values.priority}
                    onChange={(event) => set("priority", event.target.value)}
                  >
                    {PRIORITIES.map((priority) => (
                      <option key={priority} value={priority}>
                        {PRIORITY_LABELS[priority]}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <div className="field">
                <Fixed
                  label="Assigned by"
                  value={reassigned ? `${viewer.name} (you)` : task.assignedBy}
                />
                <p className="hint">
                  {reassigned
                    ? "Updated when you save a new owner."
                    : "Changes to you if you change the owner."}
                </p>
              </div>
            </div>
          </>
        ) : (
          status
        )}
        <div className="two">
          {(["startDate", "dueDate"] as const).map((field) => (
            <Field
              key={field}
              field={field}
              label={field === "startDate" ? "Start date" : "Due date"}
              optional
              error={errors[field]}
            >
              {(attributes) => (
                <input
                  {...attributes}
                  name={field}
                  type="date"
                  value={values[field]}
                  readOnly={busy}
                  onChange={(event) => set(field, event.target.value)}
                />
              )}
            </Field>
          ))}
        </div>
        {details ? (
          <Visibility
            value={values.visibility}
            wasShared={original.visibility === "SHARED"}
            taskKey={task.key}
            client={task.client}
            awaitingVersion={task.awaitingVersion}
            error={errors.visibility}
            onChange={(value) => set("visibility", value)}
          />
        ) : (
          <p className="hint">Ask an Admin or Manager to change anything else.</p>
        )}
        <div className="formfoot">
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? <Busy>Saving...</Busy> : "Save changes"}
          </button>
          <button
            className="btn btn-secondary"
            type="button"
            disabled={busy}
            onClick={() => router.push(back)}
          >
            Cancel
          </button>
        </div>
      </form>
    </>
  );
}

function Visibility({
  value,
  wasShared,
  taskKey,
  client,
  awaitingVersion,
  error,
  onChange,
}: {
  value: string;
  /** It is Shared as stored, not only as chosen. */
  wasShared: boolean;
  taskKey: string;
  client: string | null;
  /** The version the client is being asked to approve, if a request waits. */
  awaitingVersion: number | null;
  error?: string;
  onChange: (value: string) => void;
}) {
  const waiting = awaitingVersion !== null;
  const choices = [
    ["INTERNAL", "Only your team can see this task."],
    [
      "SHARED",
      client
        ? `People at ${client} will be able to see this task.`
        : "Not available: this task has no client.",
    ],
  ] as const;
  return (
    <>
    <fieldset
      className="roles"
      id={fieldId("visibility")}
      tabIndex={-1}
      aria-invalid={error ? true : undefined}
    >
      <legend>Visibility</legend>
      {waiting && (
        <p className="hint">
          {error
            ? `${taskKey} is waiting for ${client} to approve version ${awaitingVersion}. `
            : `Waiting for ${client} to approve version ${awaitingVersion}, so this task must stay shared until the request is withdrawn.`}
          {error && (
            <>
              <Link href={`/tasks/${taskKey}#approval`}>
                Open the approval request
              </Link>
              , withdraw it, then make the task Internal.
            </>
          )}
        </p>
      )}
      {choices.map(([choice, hint]) => (
        <label
          key={choice}
          className={value === choice ? "choice on" : "choice"}
        >
          <input
            type="radio"
            name="visibility"
            value={choice}
            checked={value === choice}
            disabled={choice === "SHARED" && !client}
            onChange={() => onChange(choice)}
          />
          <span>
            {VISIBILITY_LABELS[choice]}
            <span>{hint}</span>
          </span>
        </label>
      ))}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </fieldset>
    {wasShared && !waiting && value === "INTERNAL" && client && (
      <div className="alert alert-warning" role="status">
        {client} will stop seeing {taskKey}, its Shared comments and its Shared
        deliverable versions. Nothing is deleted.
      </div>
    )}
    </>
  );
}
