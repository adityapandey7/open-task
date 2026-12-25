"use client";

// The quick-add box at the top of every signed-in page (S29 mockup). Typed text
// is read into task fields, checked by the person, then created through the same
// createTask as "New task", so server validation stays the single source.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import {
  blockingProblems,
  FLAG_MESSAGES,
  flagsOf,
  PREVIEW_ORDER,
  readCount,
  type PreviewFlag,
} from "@/lib/quick-add-form";
import {
  mayOwn,
  PRIORITIES,
  PRIORITY_LABELS,
  type TaskErrors,
} from "@/lib/task";
import type { QuickAddPreview } from "@/server/work/quick-add";
import { Busy } from "../../_components/ui";
import { useAction } from "../people/use-action";
import { createTask, previewQuickAdd } from "../tasks/actions";
import { Fixed } from "../tasks/field";

type Options = Extract<QuickAddPreview, { status: "ok" }>["options"];

interface Values {
  title: string;
  clientId: string;
  dueDate: string;
  priority: string;
  ownerId: string;
}

/** Which fields were filled in from the text. */
interface Read {
  title: boolean;
  client: boolean;
  due: boolean;
  priority: boolean;
}

interface Preview {
  /** A new one for each preview, so that focus moves each time. */
  id: number;
  options: Options;
  read: Read;
  flags: PreviewFlag[];
}

const fieldId = (field: string) => `qa-${field}`;
const NO_CLIENTS =
  "You can create tasks once a workspace Admin assigns you to a client.";

const Check = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="3"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="m5 12.5 4.5 4.5L19 7" />
  </svg>
);

function Label({
  field,
  label,
  note,
  read,
}: {
  field: string;
  label: string;
  note?: string;
  read?: boolean;
}) {
  return (
    <div className="lrow">
      <label htmlFor={fieldId(field)}>
        {label}
        {note && <span className="opt"> {note}</span>}
      </label>
      {read && (
        <span className="src">
          <Check />
          Read from your text
        </span>
      )}
    </div>
  );
}

function Problem({ field, error }: { field: string; error?: string }) {
  if (!error) return null;
  return (
    <p className="error-text" id={`${fieldId(field)}-error`}>
      <span aria-hidden="true">&#9888;</span> {error}
    </p>
  );
}

function Flag({ field, flag }: { field: string; flag: PreviewFlag }) {
  return (
    <p className="flagmsg" id={`${fieldId(field)}-flag`}>
      <span>{FLAG_MESSAGES[flag]}</span>
    </p>
  );
}

const describedBy = (field: string, flagged: boolean, error?: string) =>
  [
    flagged && `${fieldId(field)}-flag`,
    error && `${fieldId(field)}-error`,
  ]
    .filter(Boolean)
    .join(" ") || undefined;

export function QuickAdd({ identity }: { identity: string }) {
  const pathname = usePathname();
  const { busy: reading, run: read } = useAction();
  const { busy: saving, run: save } = useAction();
  const input = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  const count = useRef(0);
  // On a narrow screen the box is folded behind one button (S151). It is open on
  // the page it was opened on, so moving to another page folds it again. The
  // button and the close control exist on narrow screens only, in the styles.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [text, setText] = useState("");
  const [textError, setTextError] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [values, setValues] = useState<Values | null>(null);
  // A new object for each attempt, so that focus moves each time.
  const [errors, setErrors] = useState<TaskErrors>({});
  const [problem, setProblem] = useState<"choice" | "failed" | null>(null);
  const [announce, setAnnounce] = useState("");
  const [created, setCreated] = useState<{
    key: string;
    owner: string | null;
    path: string;
  } | null>(null);

  // Focus: the heading when a preview opens, the first error after a save
  // attempt, the alert when saving failed.
  useEffect(() => {
    if (preview) heading.current?.focus();
  }, [preview?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const first = PREVIEW_ORDER.find((field) => errors[field]);
    if (first) document.getElementById(fieldId(first))?.focus();
  }, [errors]);

  useEffect(() => {
    if (problem === "failed") alert.current?.focus();
  }, [problem]);

  function open(options: Options, parsed: Parameters<typeof flagsOf>[0]) {
    count.current += 1;
    const flags = flagsOf(parsed);
    const filled = readCount(parsed);
    const readOf: Read = {
      title: parsed.title.trim() !== "",
      client: parsed.clientId !== "",
      due: parsed.dueDate !== "",
      priority: parsed.priority !== "",
    };
    const names: Record<PreviewFlag, string> = {
      title: "title",
      client: "client",
      due: "due date",
      priority: "priority",
    };
    const attention = flags.map((flag) => names[flag]);
    setAnnounce(
      `Preview ready. ${filled} ${filled === 1 ? "field was" : "fields were"} read from your text.` +
        (attention.length > 0
          ? ` ${attention.length === 1 ? "One needs" : `${attention.length} need`} your attention: ${attention.join(", ")}.`
          : ""),
    );
    setValues({
      title: parsed.title,
      clientId: parsed.clientId,
      dueDate: parsed.dueDate,
      priority: parsed.priority || "MEDIUM",
      ownerId: identity,
    });
    setErrors({});
    setProblem(null);
    setCreated(null);
    setPreview({ id: count.current, options, read: readOf, flags });
  }

  const narrow = () => opener.current !== null && getComputedStyle(opener.current).display !== "none";

  // Both change the screen before moving the focus: a hidden control cannot take
  // it, and a phone opens its keyboard only while the press is being handled.
  function unfold() {
    flushSync(() => setOpenedOn(pathname));
    input.current?.focus();
  }

  function fold() {
    flushSync(() => setOpenedOn(null));
    opener.current?.focus();
  }

  const opened = openedOn === pathname;

  function previewText(event: FormEvent) {
    event.preventDefault();
    if (reading || saving) return;
    if (text.trim() === "") {
      setPreview(null);
      setTextError("Type what needs doing.");
      input.current?.focus();
      return;
    }
    setTextError("");
    void read(
      () => previewQuickAdd(identity, text),
      (result) => {
        // No longer allowed to create tasks: the reloaded page will say so.
        if (result.status === "denied") return window.location.reload();
        if (result.status === "no-clients") {
          setPreview(null);
          setTextError(NO_CLIENTS);
          return input.current?.focus();
        }
        open(result.options, result.parsed);
      },
      () => {
        setPreview(null);
        setTextError("We could not read that. Please try again.");
      },
    );
  }

  function closePreview() {
    setPreview(null);
    setErrors({});
    setProblem(null);
    input.current?.focus();
  }

  return (
    <div className="qa-slot">
      {created && created.path === pathname && (
        <div className="alert alert-info qsuccess" role="status">
          <p>
            <strong>
              {created.key} created and assigned to{" "}
              {created.owner ?? "you"}.
            </strong>
          </p>
          <Link href={`/tasks/${created.key}`}>View {created.key}</Link>
        </div>
      )}
      {!opened && (
        <button type="button" className="btn btn-secondary qa-open" ref={opener} aria-expanded="false" onClick={unfold}>
          <span aria-hidden="true">+</span> Quick add
        </button>
      )}
      <section
        className={`qa${saving ? " busy" : ""}${opened ? "" : " qa-folded"}`}
        aria-labelledby="qa-h"
        onKeyDown={(event) => {
          // Escape in a list or a date picker closes that first.
          if (event.key === "Escape" && opened && !event.defaultPrevented) fold();
        }}
      >
        <div className="qa-top">
          <h4 className="qa-h" id="qa-h">
            Quick add
          </h4>
          {opened && (
            <button type="button" className="qa-close" aria-label="Close Quick add" onClick={fold}>
              <span aria-hidden="true">&times;</span>
            </button>
          )}
        </div>
        <form noValidate onSubmit={previewText}>
          <label htmlFor="qa-text">Type what needs doing</label>
          <div className="qa-row">
            <div className="field">
              <input
                id="qa-text"
                ref={input}
                type="text"
                autoComplete="off"
                placeholder="Acme homepage review Friday high"
                value={text}
                readOnly={reading || saving}
                aria-invalid={textError ? true : undefined}
                aria-describedby={textError ? "qa-text-error" : "qa-text-hint"}
                onChange={(event) => setText(event.target.value)}
              />
            </div>
            <button
              className="btn btn-primary"
              type="submit"
              disabled={reading || saving}
            >
              {reading ? <Busy>Reading...</Busy> : "Preview"}
            </button>
          </div>
          {textError ? (
            <p className="error-text" id="qa-text-error" role="alert">
              <span aria-hidden="true">&#9888;</span> {textError}
            </p>
          ) : (
            <p className="hint" id="qa-text-hint">
              Add a client, a due date or a priority if you like, for example{" "}
              <em>Acme homepage review Friday high</em>. You check everything
              before it is saved.
            </p>
          )}
        </form>
        {preview && values && (
          <PreviewForm
            preview={preview}
            values={values}
            errors={errors}
            problem={problem}
            saving={saving}
            announce={announce}
            heading={heading}
            alert={alert}
            identity={identity}
            onChange={(changes) => {
              setValues({ ...values, ...changes });
            }}
            onCancel={closePreview}
            onSubmit={(event) => {
              event.preventDefault();
              if (saving) return;
              setProblem(null);
              const found = blockingProblems(
                { title: values.title, clientId: values.clientId },
                preview.options.clientRequired,
              ) as TaskErrors;
              // A half-typed date reads as empty and must not be saved as none.
              const date = event.currentTarget.elements.namedItem("dueDate");
              if ((date as HTMLInputElement).validity.badInput) {
                found.dueDate = "Enter a valid date.";
              }
              setErrors(found);
              const first = PREVIEW_ORDER.find((field) => found[field]);
              if (first) {
                setAnnounce(`The task was not created. ${found[first]}`);
                return;
              }
              setAnnounce("Creating the task.");
              void save(
                () =>
                  createTask(identity, {
                    title: values.title,
                    description: "",
                    clientId: values.clientId,
                    projectId: "",
                    ownerId: values.ownerId,
                    statusId: preview.options.defaultStatusId,
                    priority: values.priority,
                    startDate: "",
                    dueDate: values.dueDate,
                  }),
                (result) => {
                  if (result.status === "denied") {
                    return window.location.reload();
                  }
                  if (result.status === "invalid") {
                    setErrors(result.errors);
                    setProblem("choice");
                    setAnnounce("The task was not created.");
                    return;
                  }
                  const owner = preview.options.owners.find(
                    (o) => o.id === values.ownerId,
                  );
                  setCreated({
                    key: result.key,
                    owner:
                      values.ownerId === identity ? null : (owner?.name ?? null),
                    path: pathname,
                  });
                  setPreview(null);
                  setValues(null);
                  setText("");
                  setErrors({});
                  // The opener is only in the page while the box is closed.
                  flushSync(() => setOpenedOn(null));
                  if (narrow()) opener.current?.focus();
                  else input.current?.focus();
                },
                () => {
                  setProblem("failed");
                  setAnnounce("The task was not created.");
                },
              );
            }}
          />
        )}
      </section>
    </div>
  );
}

function PreviewForm({
  preview,
  values,
  errors,
  problem,
  saving,
  announce,
  heading,
  alert,
  identity,
  onChange,
  onCancel,
  onSubmit,
}: {
  preview: Preview;
  values: Values;
  errors: TaskErrors;
  problem: "choice" | "failed" | null;
  saving: boolean;
  announce: string;
  heading: React.RefObject<HTMLHeadingElement | null>;
  alert: React.RefObject<HTMLDivElement | null>;
  identity: string;
  onChange: (changes: Partial<Values>) => void;
  onCancel: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const { options, read, flags } = preview;
  const { clients, owners, clientRequired, ownerFixed } = options;
  // Only what the form would flag: gone once the person has filled it in.
  const flagged = (flag: PreviewFlag, value: string) =>
    flags.includes(flag) && value.trim() === "";
  const self = owners.find((owner) => owner.id === identity);

  // The same owner rules as the New task form.
  const ownersFor = (clientId: string) =>
    clientId
      ? owners.filter((owner) => mayOwn(owner, clientId))
      : clientRequired
        ? owners
        : owners.filter((owner) => owner.clientIds === null);

  function chooseClient(clientId: string) {
    const kept = ownersFor(clientId).some((o) => o.id === values.ownerId);
    onChange({ clientId, ownerId: kept ? values.ownerId : identity });
  }

  const titleFlag = flagged("title", values.title);
  const clientFlag = flagged("client", values.clientId);
  const dueFlag = flagged("due", values.dueDate);
  const priorityFlag = flags.includes("priority");

  return (
    <form
      className="qp"
      noValidate
      aria-labelledby="qa-preview-h"
      onSubmit={onSubmit}
    >
      <p className="sr" role="status">
        {announce}
      </p>
      <h5 id="qa-preview-h" tabIndex={-1} ref={heading}>
        Check the details
      </h5>
      <p className="hint">
        Fields marked <strong>Read from your text</strong> were filled in for
        you. Change anything that looks wrong.
      </p>

      <div className="field">
        <Label
          field="title"
          label="Title"
          note="(required)"
          read={read.title}
        />
        <textarea
          id={fieldId("title")}
          rows={2}
          value={values.title}
          disabled={saving}
          className={titleFlag ? "flagged" : undefined}
          aria-invalid={errors.title ? true : undefined}
          aria-describedby={describedBy("title", titleFlag, errors.title)}
          onChange={(event) =>
            onChange({ title: event.target.value.replace(/\s*\n\s*/g, " ") })
          }
        />
        {titleFlag && <Flag field="title" flag="title" />}
        <Problem field="title" error={errors.title} />
      </div>

      <div className="two">
        <div className="field">
          <Label
            field="clientId"
            label="Client"
            note={clientRequired ? "(required)" : "(optional)"}
            read={read.client}
          />
          <select
            id={fieldId("clientId")}
            value={values.clientId}
            disabled={saving}
            className={clientFlag ? "flagged" : undefined}
            aria-invalid={errors.clientId ? true : undefined}
            aria-describedby={describedBy("clientId", clientFlag, errors.clientId)}
            onChange={(event) => chooseClient(event.target.value)}
          >
            <option value="">
              {clientRequired ? "Choose a client" : "No client (internal work)"}
            </option>
            {clients.map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
              </option>
            ))}
          </select>
          {clientFlag && <Flag field="clientId" flag="client" />}
          <Problem field="clientId" error={errors.clientId} />
        </div>
        <div className="field">
          <Label
            field="dueDate"
            label="Due date"
            note="(optional)"
            read={read.due}
          />
          <input
            id={fieldId("dueDate")}
            name="dueDate"
            type="date"
            value={values.dueDate}
            disabled={saving}
            className={dueFlag ? "flagged" : undefined}
            aria-invalid={errors.dueDate ? true : undefined}
            aria-describedby={describedBy("dueDate", dueFlag, errors.dueDate)}
            onChange={(event) => onChange({ dueDate: event.target.value })}
          />
          {dueFlag && <Flag field="dueDate" flag="due" />}
          <Problem field="dueDate" error={errors.dueDate} />
        </div>
      </div>

      <div className="two">
        <div className="field">
          <Label field="priority" label="Priority" read={read.priority} />
          <select
            id={fieldId("priority")}
            value={values.priority}
            disabled={saving}
            className={priorityFlag ? "flagged" : undefined}
            aria-invalid={errors.priority ? true : undefined}
            aria-describedby={describedBy(
              "priority",
              priorityFlag,
              errors.priority,
            )}
            onChange={(event) => onChange({ priority: event.target.value })}
          >
            {PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {PRIORITY_LABELS[priority]}
              </option>
            ))}
          </select>
          {priorityFlag && <Flag field="priority" flag="priority" />}
          <Problem field="priority" error={errors.priority} />
        </div>
        <div className="field">
          {ownerFixed ? (
            <>
              <Fixed
                label="Owner"
                value={`${self?.name ?? "You"} (you)`}
              />
              <p className="hint">You can create tasks for yourself only.</p>
              <Problem field="ownerId" error={errors.ownerId} />
            </>
          ) : (
            <>
              <Label field="ownerId" label="Owner" />
              <select
                id={fieldId("ownerId")}
                value={values.ownerId}
                disabled={saving}
                aria-invalid={errors.ownerId ? true : undefined}
                aria-describedby={describedBy("ownerId", false, errors.ownerId)}
                onChange={(event) => onChange({ ownerId: event.target.value })}
              >
                {ownersFor(values.clientId).map((owner) => (
                  <option key={owner.id} value={owner.id}>
                    {owner.id === identity
                      ? `${owner.name} (you)`
                      : owner.guest
                        ? `${owner.name} (Guest)`
                        : owner.name}
                  </option>
                ))}
              </select>
              <p className="hint">Defaults to you. Not read from your text.</p>
              <Problem field="ownerId" error={errors.ownerId} />
            </>
          )}
        </div>
      </div>

      {problem && !saving && (
        <div
          className="alert alert-danger"
          role="alert"
          tabIndex={-1}
          ref={alert}
        >
          {problem === "choice" ? (
            <>
              <strong>The task was not created.</strong> Check the highlighted
              choice.
              {errors.statusId && <> {errors.statusId}</>}
            </>
          ) : (
            <>
              <strong>We could not create the task.</strong> Nothing was saved.
              Your details are still here, so you can try again.
            </>
          )}
        </div>
      )}
      <div className="qfoot">
        <button className="btn btn-primary" type="submit" disabled={saving}>
          {saving ? <Busy>Creating task...</Busy> : "Create task"}
        </button>
        <button
          className="btn btn-secondary"
          type="button"
          disabled={saving}
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
