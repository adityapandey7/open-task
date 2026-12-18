"use client";

// New field and Edit field (E08 S68 mockups 7 to 18, 22, 23). Entries are
// checked here for quick feedback and again by the server, which decides. A
// failed or refused save keeps everything typed.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import {
  checkField,
  FIELD_TYPES,
  length,
  MAX_OPTIONS,
  NAME_HINTS,
  NAME_MAX,
  OPTION_MAX,
  shifted,
  summaryTitle,
  TYPE_HINTS,
  TYPE_LABELS,
  TYPE_LOCK_HINT,
  type FieldProblems,
  type FieldType,
} from "@/lib/custom-fields";
import { Busy } from "@/app/_components/ui";
import { useAction } from "../../people/use-action";
import { createField, updateField } from "./actions";
import { Crumbs, FIELDS_HREF, Ico, typeIcon, TypeChip } from "./parts";

interface Row {
  key: number;
  id: string | null;
  name: string;
  retired: boolean;
  /** Tasks holding it (S69); a used option is retired, never removed. */
  tasks: number;
}

type Failure =
  | { kind: "failed" }
  | { kind: "limit" }
  | { kind: "denied" }
  | { kind: "simple" }
  | { kind: "changed" };

export interface EditableField {
  id: string;
  name: string;
  type: FieldType;
  tasks: number;
  options: { id: string; name: string; retired: boolean; tasks: number }[];
}

const PLACEHOLDER: Record<FieldType, string> = {
  TEXT: "Type here",
  NUMBER: "0.0",
  DATE: "dd/mm/yyyy",
  DROPDOWN: "Choose an option",
};

export function FieldForm({
  viewer,
  field,
}: {
  viewer: string;
  /** Present when editing. */
  field?: EditableField;
}) {
  const router = useRouter();
  const { busy, run } = useAction();
  const editing = field !== undefined;
  const nextKey = useRef(field?.options.length ?? 0);
  const key = useRef<string | null>(null);
  const [name, setName] = useState(field?.name ?? "");
  const [type, setType] = useState<FieldType>(field?.type ?? "TEXT");
  const [rows, setRows] = useState<Row[]>(() =>
    (field?.options ?? []).map((option, index) => ({
      key: index,
      id: option.id,
      name: option.name,
      retired: option.retired,
      tasks: option.tasks,
    })),
  );
  const [problems, setProblems] = useState<FieldProblems | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [announce, setAnnounce] = useState("");
  const summary = useRef<HTMLDivElement>(null);
  const focusAfter = useRef<string | null>(null);
  const nameId = useId();
  const nameHint = useId();
  const typeHint = useId();

  // One-time key per form, so a retry cannot make a second field.
  useEffect(() => {
    key.current ??= crypto.randomUUID();
  }, []);

  useEffect(() => {
    if (problems) summary.current?.focus();
    // Only when a new set of problems arrives.
  }, [problems]);

  useEffect(() => {
    if (!focusAfter.current) return;
    document.getElementById(focusAfter.current)?.focus();
    focusAfter.current = null;
  });

  const live = rows.filter((row) => !row.retired);
  const retiredCount = rows.length - live.length;
  const full = rows.length >= MAX_OPTIONS;

  function clear(target: "name" | "options" | number) {
    setProblems((now) => {
      if (!now) return now;
      const summaryLeft = now.summary.filter((line) => line.target !== target);
      if (summaryLeft.length === 0) return null;
      const option = { ...now.option };
      if (typeof target === "number") delete option[target];
      return {
        name: target === "name" ? undefined : now.name,
        options: target === "options" ? undefined : now.options,
        option,
        summary: summaryLeft,
      };
    });
  }

  function addOption() {
    if (full || busy) return;
    const added = { key: nextKey.current++, id: null, name: "", retired: false, tasks: 0 };
    setRows((now) => [...now, added]);
    clear("options");
    focusAfter.current = `${nameId}-opt-${added.key}`;
  }

  function moveOption(index: number, by: -1 | 1) {
    const to = index + by;
    if (busy || to < 0 || to >= rows.length) return;
    const moved = rows[index]!;
    setRows(shifted(rows, index, by));
    const shown = moved.name.trim() || `option ${index + 1}`;
    setAnnounce(
      `${shown} moved ${by < 0 ? "up" : "down"}. Now option ${to + 1} of ${rows.length}.`,
    );
    focusAfter.current = `${nameId}-move-${moved.key}-${by < 0 ? "up" : "down"}`;
  }

  function submit() {
    if (busy) return;
    setFailure(null);
    const sent = rows.map(({ id, name: text, retired }) => ({
      id,
      name: text,
      retired,
    }));
    const check = checkField({ name, type, options: sent, creating: !editing });
    if (check.status === "invalid") return setProblems(check.problems);
    setProblems(null);
    void run(
      async () =>
        editing
          ? await updateField(viewer, field.id, { name, options: sent })
          : await createField(viewer, {
              name,
              type,
              options: sent,
              key: key.current,
            }),
      (result) => {
        switch (result.status) {
          case "ok":
            router.push(
              editing
                ? `${FIELDS_HREF}?saved=${encodeURIComponent(result.id)}`
                : `${FIELDS_HREF}?created=${encodeURIComponent(result.id)}`,
            );
            // Stays busy until the next page replaces this one.
            return;
          case "invalid":
            return setProblems(result.problems);
          case "limit":
            return setFailure({ kind: "limit" });
          case "denied":
            return setFailure({ kind: "denied" });
          case "simple":
            return setFailure({ kind: "simple" });
          default:
            return setFailure({ kind: "changed" });
        }
      },
      () => setFailure({ kind: "failed" }),
    );
  }

  const count = length(name);
  const verb = editing ? "save" : "create";

  return (
    <div className="cf">
      <Crumbs here={editing ? field.name : "New field"} />
      <div className="phead cf-phead">
        <div>
          <h1>{editing ? "Edit custom field" : "New custom field"}</h1>
          <p>
            {editing
              ? "Changes apply to every task straight away."
              : "It will be added to every task in the workspace."}
          </p>
        </div>
      </div>

      {failure && (
        <FormFailure
          failure={failure}
          title={`"${name.trim() || "The field"}"`}
          editing={editing}
          busy={busy}
          onRetry={submit}
        />
      )}
      {problems && (
        <div className="alert alert-danger cf-alert" role="alert" tabIndex={-1} ref={summary}>
          <Ico name="warn" />
          <div>
            <p>
              <strong>{summaryTitle(problems.summary.length, verb)}</strong>
            </p>
            <ul>
              {problems.summary.map((line) => (
                <li key={`${line.target}`}>
                  <a
                    href={`#${line.target === "name" ? nameId : line.target === "options" ? `${nameId}-add` : `${nameId}-opt-${rows[line.target]?.key}`}`}
                    onClick={(event) => {
                      event.preventDefault();
                      const id =
                        line.target === "name"
                          ? nameId
                          : line.target === "options"
                            ? `${nameId}-add`
                            : `${nameId}-opt-${rows[line.target]?.key}`;
                      document.getElementById(id)?.focus();
                    }}
                  >
                    {line.text}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <form
        className="cf-layout"
        aria-busy={busy || undefined}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="cf-card">
          <div className="cf-field">
            <label htmlFor={nameId}>Name</label>
            <input
              className="cf-input"
              id={nameId}
              value={name}
              readOnly={busy}
              autoComplete="off"
              aria-invalid={problems?.name ? true : undefined}
              aria-describedby={`${nameHint}${problems?.name ? ` ${nameId}-err` : ""}`}
              onChange={(event) => {
                setName(event.target.value);
                clear("name");
              }}
            />
            {problems?.name && (
              <p className="cf-err" id={`${nameId}-err`}>
                <Ico name="warn" />
                {problems.name}
              </p>
            )}
            <p className="cf-hint" id={nameHint}>
              {editing
                ? "Renaming updates the label on tasks and in history."
                : NAME_HINTS[type]}
            </p>
            <p className={count > NAME_MAX ? "cf-cnt over" : "cf-cnt"}>
              {count} of {NAME_MAX}
            </p>
          </div>

          {editing ? (
            <div className="cf-field">
              <span className="cf-lab" id={`${nameId}-tl`}>
                Type
              </span>
              <div className="cf-lockrow" aria-labelledby={`${nameId}-tl`} role="group">
                <Ico name="lock" />
                <div>
                  <TypeChip type={type} />
                  <p>
                    The type cannot be changed after a field is created.{" "}
                    {field.tasks > 0 &&
                      `${field.tasks} ${field.tasks === 1 ? "task already holds" : "tasks already hold"} a value in this field, and a different type could not read ${field.tasks === 1 ? "it" : "them"} back. `}
                    To use another type, archive this field and create a new
                    one.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <fieldset className="cf-field">
              <legend>Type</legend>
              <div className="cf-seg" role="radiogroup" aria-describedby={typeHint}>
                {FIELD_TYPES.map((option) => (
                  <label key={option}>
                    <input
                      type="radio"
                      name="type"
                      value={option}
                      checked={type === option}
                      disabled={busy}
                      onChange={() => {
                        setType(option);
                        clear("options");
                      }}
                    />
                    <span>
                      <Ico name={typeIcon(option)} />
                      {TYPE_LABELS[option]}
                    </span>
                  </label>
                ))}
              </div>
              <p className="cf-hint" id={typeHint}>
                {TYPE_HINTS[type]} {TYPE_LOCK_HINT}
              </p>
            </fieldset>
          )}

          {type === "DROPDOWN" && (
            <fieldset className="cf-field">
              <legend>
                Options{" "}
                <span className="cf-mut">
                  ({rows.length} of {MAX_OPTIONS}
                  {retiredCount > 0 ? `, ${retiredCount} retired` : ""})
                </span>
              </legend>
              {problems?.options && (
                <p className="cf-err cf-errblock">
                  <Ico name="warn" />
                  {problems.options}
                </p>
              )}
              <ol className="cf-opts">
                {rows.map((row, index) => {
                  const shown = row.name.trim() || `option ${index + 1}`;
                  const base = `${nameId}-opt-${row.key}`;
                  const error = problems?.option[index];
                  return (
                    <li className={row.retired ? "cf-opt cf-retired" : "cf-opt"} key={row.key}>
                      <span className="cf-n">{row.retired ? "–" : index + 1}</span>
                      <input
                        className="cf-input"
                        id={base}
                        value={row.name}
                        placeholder="New option"
                        aria-label={row.retired ? "Retired option" : `Option ${index + 1}`}
                        aria-invalid={error ? true : undefined}
                        aria-describedby={error ? `${base}-err` : undefined}
                        readOnly={busy}
                        disabled={row.retired}
                        autoComplete="off"
                        onChange={(event) => {
                          const text = event.target.value;
                          setRows((now) =>
                            now.map((r) => (r.key === row.key ? { ...r, name: text } : r)),
                          );
                          clear(index);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            addOption();
                          }
                        }}
                      />
                      <div className="cf-oa">
                        {row.retired ? (
                          <button
                            className="btn btn-secondary btn-small"
                            type="button"
                            onClick={() =>
                              setRows((now) =>
                                now.map((r) =>
                                  r.key === row.key ? { ...r, retired: false } : r,
                                ),
                              )
                            }
                          >
                            <Ico name="restore" />
                            Restore
                          </button>
                        ) : (
                          <>
                            <button
                              className="btn btn-secondary btn-small cf-icon"
                              type="button"
                              id={`${nameId}-move-${row.key}-up`}
                              aria-label={`Move ${shown} up`}
                              aria-disabled={index === 0 || undefined}
                              onClick={() => moveOption(index, -1)}
                            >
                              <Ico name="up" />
                            </button>
                            <button
                              className="btn btn-secondary btn-small cf-icon"
                              type="button"
                              id={`${nameId}-move-${row.key}-down`}
                              aria-label={`Move ${shown} down`}
                              aria-disabled={index === rows.length - 1 || undefined}
                              onClick={() => moveOption(index, 1)}
                            >
                              <Ico name="down" />
                            </button>
                            {row.tasks > 0 ? (
                              <button
                                className="btn btn-secondary btn-small"
                                type="button"
                                onClick={() =>
                                  setRows((now) =>
                                    now.map((r) =>
                                      r.key === row.key ? { ...r, retired: true } : r,
                                    ),
                                  )
                                }
                              >
                                Retire
                              </button>
                            ) : (
                              <button
                                className="btn btn-secondary btn-small cf-icon"
                                type="button"
                                aria-label={`Remove ${shown}`}
                                onClick={() => {
                                  if (busy) return;
                                  setRows((now) => now.filter((r) => r.key !== row.key));
                                  setAnnounce(`${shown} removed.`);
                                  focusAfter.current = `${nameId}-add`;
                                }}
                              >
                                <Ico name="x" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                      {editing && row.id !== null && (
                        <p className="cf-meta">
                          {row.retired
                            ? `Retired. Still shown on its ${row.tasks} tasks as "${row.name} (retired)". Not offered for new choices.`
                            : row.tasks > 0
                              ? `On ${row.tasks} ${row.tasks === 1 ? "task" : "tasks"}.`
                              : "Not used on any task, so it can be removed."}
                        </p>
                      )}
                      {error && (
                        <p className="cf-err" id={`${base}-err`}>
                          <Ico name="warn" />
                          {error}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ol>
              <button
                className="btn btn-secondary btn-small"
                type="button"
                id={`${nameId}-add`}
                aria-disabled={full || busy || undefined}
                aria-describedby={full ? `${nameId}-cap` : undefined}
                onClick={addOption}
              >
                <Ico name="plus" />
                Add option
              </button>
              {full && (
                <p className="cf-err cf-capnote" id={`${nameId}-cap`}>
                  <Ico name="warn" />
                  A dropdown can have {MAX_OPTIONS} options. Remove one to add
                  another.
                </p>
              )}
              <p className="cf-live2" role="status">
                {announce}
              </p>
              <p className="cf-hint">
                Up to {OPTION_MAX} characters each. Options must be different
                from each other. Press Enter in an option box to add the next
                one.
              </p>
            </fieldset>
          )}

          <div className="cf-formfoot">
            <button
              className="btn btn-primary"
              type="submit"
              aria-disabled={busy || undefined}
              aria-busy={busy || undefined}
            >
              {busy ? (
                <Busy>{editing ? "Saving..." : "Creating..."}</Busy>
              ) : editing ? (
                "Save changes"
              ) : (
                "Create field"
              )}
            </button>
            <Link
              className="btn btn-secondary"
              href={FIELDS_HREF}
              aria-disabled={busy || undefined}
              onClick={(event) => busy && event.preventDefault()}
            >
              Cancel
            </Link>
          </div>
        </div>

        <aside className="cf-preview" aria-label="Preview on a task">
          <h2>On a task</h2>
          <p className="cf-presum">How this field looks when someone edits a task.</p>
          <div className="cf-pf">
            <span className="cf-plab">{name.trim() || "Field name"}</span>
            <div className={type === "DROPDOWN" ? "cf-fake sel" : "cf-fake"}>
              <span>{PLACEHOLDER[type]}</span>
              {type === "DATE" && <Ico name="date" />}
              {type === "DROPDOWN" && <Ico name="down" />}
            </div>
          </div>
          {type === "DROPDOWN" && (
            <p className="cf-presum">
              {live.length === 0
                ? "Add options to see the choices."
                : `Choices, in this order: ${live.map((r) => r.name.trim() || "(empty)").join(", ")}, and "None" to clear it.`}
            </p>
          )}
          <p className="cf-foot">
            {editing && field.tasks > 0
              ? `On ${field.tasks} ${field.tasks === 1 ? "task" : "tasks"}. `
              : ""}
            Clients never see custom fields, even on shared tasks.
          </p>
        </aside>
      </form>
    </div>
  );
}

function FormFailure({
  failure,
  title,
  editing,
  busy,
  onRetry,
}: {
  failure: Failure;
  /** The field's name in quotes, for the headline. */
  title: string;
  editing: boolean;
  busy: boolean;
  onRetry: () => void;
}) {
  if (failure.kind === "simple") {
    return (
      <div className="alert alert-warning cf-alert" role="alert">
        <Ico name="info" />
        <div>
          <p>
            <strong>Advanced mode was switched off.</strong>
          </p>
          <p>
            Custom fields are only available in Advanced mode. Nothing was
            saved. Your fields and values are kept, and they come back when
            Advanced mode is switched on again.
          </p>
          <Link className="btn btn-secondary btn-small" href="/settings/mode">
            Open workspace mode
          </Link>
        </div>
      </div>
    );
  }
  const text = {
    failed: {
      head: `We could not ${editing ? "save" : "create"} ${title}.`,
      body: "Nothing was saved. Your entries are still here.",
    },
    limit: {
      head: `${title} was not created.`,
      body: "Another Admin just added the 20th field, so the workspace is at its limit. Your entries are still here. Archive an unused field, then try again.",
    },
    denied: {
      head: "You can no longer manage custom fields.",
      body: "Your role changed while you were editing. Nothing was saved. Ask a workspace Admin to make the change.",
    },
    changed: {
      head: `${title} was changed or archived.`,
      body: "Another Admin changed this field while you were editing. Nothing was saved. Your entries are still here.",
    },
  }[failure.kind];
  return (
    <div className="alert alert-danger cf-alert" role="alert">
      <Ico name="warn" />
      <div>
        <p>
          <strong>{text.head}</strong>
        </p>
        <p>{text.body}</p>
        {failure.kind === "failed" ? (
          <button
            className="btn btn-secondary btn-small"
            type="button"
            aria-disabled={busy || undefined}
            onClick={() => !busy && onRetry()}
          >
            Try again
          </button>
        ) : (
          <Link
            className="btn btn-secondary btn-small"
            href={failure.kind === "denied" ? "/settings" : FIELDS_HREF}
          >
            {failure.kind === "denied" ? "Back to Settings" : "Open the field list"}
          </Link>
        )}
      </div>
    </div>
  );
}
