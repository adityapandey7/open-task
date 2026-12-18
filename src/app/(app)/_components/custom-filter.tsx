"use client";

// The Custom fields group of the filter bar (E08 S69 mockup states 15 to 19 and
// 24): a list of the fields, and one editor per field type. Used in the desktop
// popover and, as expandable rows, in the phone sheet. Nothing here is drawn in
// Simple mode or for a Client: the bar does not pass any fields then.
import { useState } from "react";
import { TYPE_LABELS } from "@/lib/custom-fields";
import {
  dayChip,
  readFilterInput,
  type CustomFilterValue,
  type FilterInput,
} from "@/lib/custom-values";
import {
  customFilters,
  withCustom,
  type CustomFilterField,
} from "@/lib/task-filters";
import type { TaskQuery } from "@/lib/task-query";

const Warn = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="M12 3 2 20h20L12 3ZM12 10v4M12 17.5v.5"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** What the filter of a field says in the list, or null when it has none. */
function filterOf(
  query: TaskQuery,
  options: { custom: CustomFilterField[] },
  id: string,
): CustomFilterValue | null {
  return (
    customFilters(query, options).find((entry) => entry.field.id === id)
      ?.filter ?? null
  );
}

/** The inputs a filter starts with. */
function inputOf(filter: CustomFilterValue | null): FilterInput {
  if (!filter) return {};
  switch (filter.type) {
    case "TEXT":
      return { contains: filter.contains };
    case "NUMBER":
      return { min: filter.min ?? "", max: filter.max ?? "" };
    case "DATE":
      return {
        from: filter.from ? dayChip(filter.from) : "",
        to: filter.to ? dayChip(filter.to) : "",
      };
    case "DROPDOWN":
      return {};
  }
}

/** One field's inputs, with Apply and Clear. */
export function CustomEditor({
  field,
  value,
  where,
  onApply,
  onBack,
}: {
  field: CustomFilterField;
  value: TaskQuery;
  where: "popover" | "sheet";
  /** The query to go to: the field's filter set, or removed. */
  onApply: (next: TaskQuery) => void;
  onBack?: () => void;
}) {
  const current = filterOf(value, { custom: [field] }, field.id);
  const [input, setInput] = useState<FilterInput>(inputOf(current));
  const [picked, setPicked] = useState<string[]>(
    current?.type === "DROPDOWN" ? current.optionIds : [],
  );
  const [errors, setErrors] = useState<Partial<Record<keyof FilterInput, string>>>(
    {},
  );
  const id = `cfe-${where}-${field.id}`;
  // The sheet applies the whole draft at once, so each change takes effect.
  const live = where === "sheet";

  function commit(next: FilterInput, chosen: string[]) {
    if (field.type === "DROPDOWN") {
      onApply(
        withCustom(
          value,
          field.id,
          chosen.length ? { type: "DROPDOWN", optionIds: chosen } : null,
        ),
      );
      return;
    }
    const read = readFilterInput(field, next);
    if (read.status === "invalid") {
      setErrors(read.errors);
      return;
    }
    setErrors({});
    onApply(withCustom(value, field.id, read.filter));
  }

  function change(patch: FilterInput) {
    const next = { ...input, ...patch };
    setInput(next);
    setErrors({});
    // In the sheet a valid change goes straight to the draft.
    if (live) {
      const read = readFilterInput(field, next);
      if (read.status === "ok") onApply(withCustom(value, field.id, read.filter));
      else setErrors(read.errors);
    }
  }

  function box(name: keyof FilterInput, label: string, hint?: string) {
    const error = errors[name];
    return (
      <div>
        <label htmlFor={`${id}-${name}`}>{label}</label>
        <input
          id={`${id}-${name}`}
          type="text"
          inputMode={field.type === "NUMBER" ? "decimal" : undefined}
          autoComplete="off"
          placeholder={hint}
          value={input[name] ?? ""}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-${name}-e` : undefined}
          onChange={(event) => change({ [name]: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !live) {
              event.preventDefault();
              commit(input, picked);
            }
          }}
        />
        {error && (
          <p className="tf-err" id={`${id}-${name}-e`}>
            <Warn />
            <span>{error}</span>
          </p>
        )}
      </div>
    );
  }

  const active = field.options.filter((option) => !option.retired);
  const archived = field.options.filter(
    (option) => option.retired && (option.inUse || picked.includes(option.id)),
  );
  function toggle(optionId: string) {
    const next = picked.includes(optionId)
      ? picked.filter((candidate) => candidate !== optionId)
      : [...picked, optionId];
    setPicked(next);
    if (live) commit(input, next);
  }
  const option = (item: { id: string; name: string }) => (
    <li key={item.id}>
      <label className="tf-opt">
        <input
          type="checkbox"
          checked={picked.includes(item.id)}
          onChange={() => toggle(item.id)}
        />
        <span>{item.name}</span>
      </label>
    </li>
  );

  return (
    <div className="tf-cf" role="group" aria-label={`${field.name} filter`}>
      {onBack && (
        <button type="button" className="tf-link" onClick={onBack}>
          Back to fields
        </button>
      )}
      <p className="tf-cfhead">
        <strong>{field.name}</strong>
        <small>
          ({TYPE_LABELS[field.type].toLowerCase()}
          {field.archived ? ", archived" : ""})
        </small>
      </p>
      {field.type === "TEXT" && box("contains", "Contains", "For example nova")}
      {field.type === "NUMBER" && (
        <div className="tf-pair">
          {box("min", "Min", "50000")}
          {box("max", "Max", "200000")}
        </div>
      )}
      {field.type === "DATE" && (
        <div className="tf-pair">
          {box("from", "From", "20 Dec 2026")}
          {box("to", "To", "15 Jan 2027")}
        </div>
      )}
      {field.type === "DROPDOWN" && (
        <>
          {active.length > 0 && <ul className="tf-opts">{active.map(option)}</ul>}
          {archived.length > 0 && (
            <>
              <p className="tf-sub">Archived options in use</p>
              <ul className="tf-opts">
                {archived.map((item) =>
                  option({ id: item.id, name: `${item.name} (archived option)` }),
                )}
              </ul>
            </>
          )}
        </>
      )}
      {field.type === "TEXT" && (
        <p className="tf-plain">Not case sensitive. Matches anywhere in the value.</p>
      )}
      {field.type === "NUMBER" && (
        <p className="tf-plain">Both ends included. Leave one empty for no limit.</p>
      )}
      {field.type === "DATE" && (
        <p className="tf-plain">Both days included. Leave one empty for no limit.</p>
      )}
      {!live && (
        <div className="tf-foot">
          <button
            type="button"
            className="tf-link"
            disabled={current === null && !hasText(input, picked)}
            onClick={() => {
              setInput({});
              setPicked([]);
              setErrors({});
              onApply(withCustom(value, field.id, null));
            }}
          >
            Clear
          </button>
          <button
            type="button"
            className="btn btn-primary btn-small"
            onClick={() => commit(input, picked)}
          >
            Apply
          </button>
        </div>
      )}
    </div>
  );
}

const hasText = (input: FilterInput, picked: string[]) =>
  picked.length > 0 || Object.values(input).some((text) => (text ?? "") !== "");

/** The desktop menu: the fields, then one field's editor in its place. */
export function CustomMenu({
  fields,
  value,
  onApply,
}: {
  fields: CustomFilterField[];
  value: TaskQuery;
  onApply: (next: TaskQuery) => void;
}) {
  const [at, setAt] = useState<string | null>(null);
  const field = fields.find((candidate) => candidate.id === at);
  if (fields.length === 0) {
    return (
      <p className="tf-plain">
        None defined yet. An Admin can define fields in Settings, Custom fields.
      </p>
    );
  }
  if (field) {
    return (
      <CustomEditor
        key={field.id}
        field={field}
        value={value}
        where="popover"
        onBack={() => setAt(null)}
        onApply={(next) => {
          setAt(null);
          onApply(next);
        }}
      />
    );
  }
  const live = fields.filter((candidate) => !candidate.archived);
  const old = fields.filter((candidate) => candidate.archived && candidate.inUse);
  const row = (item: CustomFilterField) => (
    <li key={item.id}>
      <button
        type="button"
        className="tf-cfrow"
        data-cf-field={item.id}
        onClick={() => setAt(item.id)}
      >
        <span>
          {item.name}
          {item.archived ? " (archived)" : ""}
        </span>
        <small>
          {TYPE_LABELS[item.type]}
          {filterOf(value, { custom: fields }, item.id) ? ", on" : ""}
        </small>
      </button>
    </li>
  );
  return (
    <>
      <ul className="tf-opts">{live.map(row)}</ul>
      {old.length > 0 && (
        <>
          <p className="tf-sub">Archived fields with values</p>
          <ul className="tf-opts">{old.map(row)}</ul>
        </>
      )}
    </>
  );
}
