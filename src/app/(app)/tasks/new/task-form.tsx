"use client";

// The "New task" form (S15 mockup).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import {
  checkTask,
  mayOwn,
  PRIORITIES,
  PRIORITY_LABELS,
  TASK_FIELDS,
  type TaskErrors,
  type TaskInput,
} from "@/lib/task";
import { taskCount } from "@/lib/status";
import type { TaskFormOptions } from "@/server/work/tasks";
import { Busy } from "../../../_components/ui";
import { loadAfresh, useAction } from "../../people/use-action";
import { createTask } from "../actions";
import { Field, fieldId, Fixed } from "../field";
import { AllClientsDialog } from "./all-clients-dialog";

/** The Client choice that is not a client. */
const ALL_CLIENTS = "all";

// Not crypto.randomUUID, which a plain-http address does not have.
const newRequestId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

export function TaskForm({
  viewer,
  options,
}: {
  viewer: { id: string; name: string };
  options: TaskFormOptions;
}) {
  const { clients, projects, owners, statuses, clientRequired, ownerFixed } =
    options;
  const initial: TaskInput = {
    title: "",
    description: "",
    clientId: "",
    projectId: "",
    ownerId: viewer.id,
    statusId: options.defaultStatusId,
    priority: "MEDIUM",
    startDate: "",
    dueDate: "",
  };
  const router = useRouter();
  const { busy: saving, run } = useAction();
  const [values, setValues] = useState(initial);
  // A new object for each attempt, so that focus moves each time.
  const [errors, setErrors] = useState<TaskErrors>({});
  const [problem, setProblem] = useState<"choice" | "failed" | null>(null);
  // Until the new task's page has taken over: no second submit.
  const [created, setCreated] = useState(false);
  const busy = saving || created;
  // "All clients": one task each, confirmed in a dialog first.
  const forAll = values.clientId === ALL_CLIENTS;
  const offerAll = !ownerFixed && clients.length > 0;
  const [confirming, setConfirming] = useState(false);
  // One for what is in the form: retrying cannot create it twice.
  const [requestId, setRequestId] = useState("");
  const [refused, setRefused] = useState(false);
  const [ownerNote, setOwnerNote] = useState("");

  // The page is kept while another is shown; come back to an empty form.
  useEffect(
    () => () => {
      setValues(initial);
      setErrors({});
      setProblem(null);
      setCreated(false);
      setConfirming(false);
      setRequestId("");
      setRefused(false);
      setOwnerNote("");
    },
    // Only when hidden, not whenever the options are loaded again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    const first = TASK_FIELDS.find((field) => errors[field]);
    if (first) document.getElementById(fieldId(first))?.focus();
  }, [errors]);

  const set = (changes: Partial<TaskInput>) => {
    setRequestId("");
    setValues((before) => ({ ...before, ...changes }));
  };

  const ownersFor = (clientId: string) => {
    // Someone who can own every copy: no Guests.
    if (clientId === ALL_CLIENTS) {
      return owners.filter(
        (owner) => !owner.guest && clients.every((c) => mayOwn(owner, c.id)),
      );
    }
    if (clientId)return owners.filter((owner) => mayOwn(owner, clientId));
    // A Manager must still choose a client; until then anyone may be picked.
    return clientRequired
      ? owners
      : owners.filter((owner) => owner.clientIds === null);
  };

  function chooseClient(clientId: string) {
    const kept = ownersFor(clientId).some((o) => o.id === values.ownerId);
    let ownerId = kept ? values.ownerId : viewer.id;
    let note = "";
    // For all clients a lost choice is not replaced silently.
    const lost = owners.find((o) => o.id === values.ownerId);
    if (clientId === ALL_CLIENTS && !kept) {
      ownerId = "";
      if (lost) {
        note = lost.guest
          ? `${lost.name} is a Guest. Choose an owner.`
          : `${lost.name} is not assigned to all ${clients.length} clients. Choose an owner.`;
      }
    }
    setOwnerNote(note);
    set({ clientId, projectId: "", ownerId });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setProblem(null);
    const check = checkTask(values);
    const found: TaskErrors =
      check.status === "invalid" ? { ...check.errors } : {};
    if (clientRequired && !values.clientId) found.clientId = "Choose a client.";
    if (forAll && !values.ownerId) found.ownerId = "Choose an owner.";
    // A half-typed date reads as empty, and must not be saved as none.
    for (const field of ["startDate", "dueDate"] as const) {
      const input = event.currentTarget.elements.namedItem(field);
      if ((input as HTMLInputElement).validity.badInput) {
        found[field] = "Enter a valid date.";
      }
    }
    setErrors(found);
    setOwnerNote("");
    if (Object.keys(found).length > 0) return;
    if (forAll) {
      if (!requestId) setRequestId(newRequestId());
      return setConfirming(true);
    }
    void run(
      () => createTask(viewer.id, values),
      (result) => {
        // No longer allowed to create at all: the page will say so.
        if (result.status === "denied") return loadAfresh("/tasks/new");
        if (result.status === "invalid") {
          setErrors(result.errors);
          return setProblem("choice");
        }
        setCreated(true);
        router.push(`/tasks/${result.key}?created=1`);
      },
      () => setProblem("failed"),
    );
  }

  const chosenProjects = projects.filter((p) => p.clientId === values.clientId);
  const copies = taskCount(clients.length);

  if (refused) {
    return (
      <>
        <div className="alert alert-danger" role="alert">
          <strong>No tasks were created.</strong> You cannot create tasks for
          all clients.
        </div>
        <div className="actions">
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => loadAfresh("/tasks")}
          >
            Go to Tasks
          </button>
        </div>
      </>
    );
  }

  return (
    <form className="form" noValidate onSubmit={submit}>
      {problem && !busy && (
        <div className="alert alert-danger" role="alert">
          {problem === "choice" ? (
            <>
              <strong>
                {forAll
                  ? "No tasks were created."
                  : "The task was not created."}
              </strong>{" "}
              Check the highlighted choice.
            </>
          ) : (
            <>
              <strong>We could not create the task.</strong> Please try again.
            </>
          )}
        </div>
      )}
      <Field field="title" label="Title" error={errors.title}>
        {(attributes) => (
          <input
            {...attributes}
            type="text"
            autoComplete="off"
            value={values.title}
            readOnly={busy}
            onChange={(event) => set({ title: event.target.value })}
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
            onChange={(event) => set({ description: event.target.value })}
          />
        )}
      </Field>

      <div className="two">
        <div>
          <Field
            field="clientId"
            label="Client"
            optional={!clientRequired}
            error={errors.clientId}
          >
            {(attributes) => (
              <select
                {...attributes}
                value={values.clientId}
                onChange={(event) => chooseClient(event.target.value)}
              >
                <option value="">
                  {clientRequired
                    ? "Choose a client"
                    : "No client (internal work)"}
                </option>
                {offerAll && (
                  <option value={ALL_CLIENTS}>
                    All clients (one task each)
                  </option>
                )}
                {clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {forAll && (
            <p className="hint">
              {clients.length === 1
                ? "1 task, for "
                : `${clients.length} separate tasks, one for each of `}
              {clients.length === 1
                ? `${clients[0].name}.`
                : clientRequired
                  ? "your clients."
                  : "the clients."}
            </p>
          )}
          {options.noClientsYet && (
            <p className="hint">
              No clients yet. <Link href="/clients">Add a client</Link> to file
              work under it.
            </p>
          )}
        </div>
        <div>
          <Field
            field="projectId"
            label="Project"
            optional
            error={errors.projectId}
          >
            {(attributes) => (
              <select
                {...attributes}
                disabled={!values.clientId || forAll}
                value={values.projectId}
                onChange={(event) => set({ projectId: event.target.value })}
              >
                <option value="">
                  {values.clientId ? "No project" : "Choose a client first"}
                </option>
                {chosenProjects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {forAll && <p className="hint">Not available with All clients.</p>}
        </div>
      </div>

      <div className="two">
        {ownerFixed ? (
          <div className="field">
            <Fixed label="Owner" value={`${viewer.name} (you)`} />
            <p className="hint">You can create tasks for yourself only.</p>
            {errors.ownerId && (
              <p className="error-text" role="alert">
                {errors.ownerId}
              </p>
            )}
          </div>
        ) : (
          <div>
            <Field
              field="ownerId"
              label="Owner"
              error={errors.ownerId ?? (ownerNote || undefined)}
            >
              {(attributes) => (
                <select
                  {...attributes}
                  value={values.ownerId}
                  onChange={(event) => {
                    setOwnerNote("");
                    set({ ownerId: event.target.value });
                  }}
                >
                  {forAll && <option value="">Choose an owner</option>}
                  {ownersFor(values.clientId).map((owner) => (
                    <option key={owner.id} value={owner.id}>
                      {owner.guest ? `${owner.name} (Guest)` : owner.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {forAll && <p className="hint">Owns every copy.</p>}
          </div>
        )}
        <div className="field">
          <Fixed label="Assigned by" value={`${viewer.name} (you)`} />
        </div>
      </div>

      <div className="two">
        <Field field="statusId" label="Status" error={errors.statusId}>
          {(attributes) => (
            <select
              {...attributes}
              value={values.statusId}
              onChange={(event) => set({ statusId: event.target.value })}
            >
              {statuses.map((status) => (
                <option key={status.id} value={status.id}>
                  {status.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field field="priority" label="Priority" error={errors.priority}>
          {(attributes) => (
            <select
              {...attributes}
              value={values.priority}
              onChange={(event) => set({ priority: event.target.value })}
            >
              {PRIORITIES.map((priority) => (
                <option key={priority} value={priority}>
                  {PRIORITY_LABELS[priority]}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>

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
                onChange={(event) => set({ [field]: event.target.value })}
              />
            )}
          </Field>
        ))}
      </div>

      <p className="hint">New tasks are Internal: clients cannot see them.</p>
      <div className="formfoot">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? (
            <Busy>Creating...</Busy>
          ) : forAll ? (
            `Create ${copies}...`
          ) : (
            "Create task"
          )}
        </button>
        <button
          className="btn btn-secondary"
          type="button"
          disabled={busy}
          onClick={() => router.push("/tasks")}
        >
          Cancel
        </button>
      </div>
      {confirming && (
        <AllClientsDialog
          viewerId={viewer.id}
          values={{ ...values, clientId: "", projectId: "" }}
          clients={clients}
          requestId={requestId}
          onCreated={() => router.push(`/tasks?split=${requestId}`)}
          onInvalid={(found) => {
            setConfirming(false);
            setErrors(found);
            setProblem("choice");
          }}
          onDenied={() => {
            setConfirming(false);
            setRefused(true);
          }}
          onClose={() => setConfirming(false)}
        />
      )}
    </form>
  );
}
