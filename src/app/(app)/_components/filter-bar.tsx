"use client";

// The core filter bar (S49 mockup), the same on /tasks and /dashboard. The
// address is the state: every change is a navigation to the new query string
// (back to page 1), so reload, Back and a shared link all keep the filters.
// Desktop pickers apply on each tick; a phone gets a Filters sheet that applies
// on "Show N tasks".
import { useRouter } from "next/navigation";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { formatCount } from "@/lib/dashboard";
import {
  chipGroups,
  clearFilters,
  dueLabel,
  FIELD_LABELS,
  filterCount,
  hasDue,
  partlyUsable,
  REPEAT_LABELS,
  REPEAT_MODES,
  repeatMode,
  splitUnusable,
  toggleValue,
  valuesOf,
  withCustom,
  withDue,
  withField,
  withRepeat,
  type FilterField,
  type FilterOptions,
} from "@/lib/task-filters";
import { TYPE_LABELS } from "@/lib/custom-fields";
import { CustomEditor, CustomMenu } from "./custom-filter";
import { keepView } from "@/lib/saved-views";
import { groupSummary } from "@/lib/task-groups";
import {
  serialiseTaskQuery,
  taskQueryHref,
  type TaskQuery,
} from "@/lib/task-query";
import { DueEditor } from "./due-editor";
import { countTasks } from "./filter-actions";
import { IgnoredNotice } from "./ignored-notice";
import { AlertIcon, ArchiveIcon } from "./state-icons";

/** The bar, left to right: the due date sits between Priority and Approval. */
export const BAR = [
  "clients",
  "projects",
  "assignees",
  "assignedBy",
  "statuses",
  "priorities",
  "due",
  "approvals",
  "tags",
  "repeats",
] as const;
export type BarField = (typeof BAR)[number];
export const barLabel = (field: BarField) =>
  field === "due"
    ? "Due date"
    : field === "repeats"
      ? "Repeats"
      : FIELD_LABELS[field];

/** Any, Recurring or One-time: one choice, so radios (E08 S66 mockup 19). */
function RepeatList({
  value,
  onPick,
}: {
  value: TaskQuery;
  onPick: (mode: (typeof REPEAT_MODES)[number]) => void;
}) {
  const current = repeatMode(value);
  return (
    <ul className="tf-opts" role="radiogroup" aria-label="Repeats">
      <li className="tf-opthead" role="presentation">
        Show tasks that are
      </li>
      {REPEAT_MODES.map((mode) => (
        <li key={mode}>
          <label className="tf-opt">
            <input
              type="radio"
              name="tf-repeats"
              checked={current === mode}
              onChange={() => onPick(mode)}
            />
            <span>
              {REPEAT_LABELS[mode].name}
              <small>{REPEAT_LABELS[mode].note}</small>
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}

const Funnel = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="M3 5h18l-7 8v6l-4 2v-8L3 5z"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
    />
  </svg>
);

const Chevron = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="m6 9 6 6 6-6"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const Cross = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="M6 6l12 12M18 6 6 18"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    />
  </svg>
);

/** Names neither the value nor whether it exists (S49 mockup state 10). */
function UnusableChip({
  label,
  disabled,
  onRemove,
}: {
  label: string;
  disabled: boolean;
  onRemove: () => void;
}) {
  return (
    <span className="tf-chip warn">
      <span>
        <AlertIcon />
        A filter you cannot use
      </span>
      <button type="button" aria-label={label} disabled={disabled} onClick={onRemove}>
        <Cross />
      </button>
    </span>
  );
}

/** A searchable checkbox list for one field. */
function OptionList({
  field,
  options,
  selected,
  onToggle,
  onClear,
}: {
  field: FilterField;
  options: FilterOptions[FilterField];
  selected: string[];
  onToggle: (id: string) => void;
  onClear?: () => void;
}) {
  const [search, setSearch] = useState("");
  const label = FIELD_LABELS[field];
  const shown = options.filter((option) =>
    option.label.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <>
      {field !== "approvals" && (
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={`Search ${label.toLowerCase()}`}
          aria-label={`Search ${label.toLowerCase()}`}
        />
      )}
      {options.length === 0 ? (
        <p className="tf-plain">
          {field === "tags"
            ? "No tags exist yet. Add tags on a task and they appear here."
            : "Nothing to choose from yet."}
        </p>
      ) : shown.length === 0 ? (
        <p className="tf-plain">
          No {label.toLowerCase()} matches &quot;{search}&quot;.
        </p>
      ) : (
        <ul className="tf-opts">
          {shown.map((option) => (
            <li key={option.id}>
              <label className="tf-opt">
                <input
                  type="checkbox"
                  checked={selected.includes(option.id)}
                  onChange={() => onToggle(option.id)}
                />
                <span>
                  {option.label}
                  {option.note && <small>{option.note}</small>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {onClear && (
        <div className="tf-foot">
          <span>
            {selected.length ? `${selected.length} selected` : "None selected"}
          </span>
          <button
            type="button"
            className="tf-link"
            disabled={selected.length === 0}
            onClick={onClear}
          >
            Clear
          </button>
        </div>
      )}
    </>
  );
}

export function FilterBar({
  path,
  viewerId,
  query,
  options,
  total,
  everything,
  forcedEmpty,
  ignored,
  asOf,
  groupTotal = null,
  failed = false,
  plain = false,
  hidden = [],
  surface,
}: {
  /** Pickers this page does not offer: My Work has no Assignee (S52). */
  hidden?: readonly BarField[];
  /** "MY_WORK" counts "Show N tasks" in My Work's own base list. */
  surface?: "MY_WORK";
  /** How many groups the list has when it is grouped (S51), else null. */
  groupTotal?: number | null;
  /** The grouped list could not be read: no count is worth saying. */
  failed?: boolean;
  /**
   * Say "9 tasks" with no filter and no grouping too (S51 mockup state 1); for
   * a list whose heading does not already say it.
   */
  plain?: boolean;
  /** The page the filters belong to: "/tasks" or "/dashboard". */
  path: string;
  viewerId: string;
  query: TaskQuery;
  options: FilterOptions;
  total: number;
  everything: number;
  forcedEmpty: boolean;
  /** Filters of the address that held an unusable value and lost it. */
  ignored: string[];
  /** When the page was read (ISO): the week "This week" means. */
  asOf: string;
}) {
  const now = new Date(asOf);
  const fields = BAR.filter((field) => !hidden.includes(field));
  const router = useRouter();
  const [pending, start] = useTransition();
  const key = serialiseTaskQuery(query);
  // What is ticked now: ahead of the address until the new page arrives.
  const [seen, setSeen] = useState(key);
  const [local, setLocal] = useState(query);
  if (seen !== key) {
    setSeen(key);
    setLocal(query);
  }

  const go = (next: TaskQuery) => {
    setLocal(next);
    start(() =>
      router.push(taskQueryHref(path, keepView({ ...next, page: 1 }))),
    );
  };

  useEffect(() => {
    if (pending) document.body.dataset.filtering = "1";
    else delete document.body.dataset.filtering;
    return () => {
      delete document.body.dataset.filtering;
    };
  }, [pending]);

  // ---- Desktop pickers ----
  const [open, setOpen] = useState<BarField | "custom" | null>(null);
  const desk = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (!desk.current?.contains(event.target as Node)) setOpen(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        const field = open;
        setOpen(null);
        desk.current
          ?.querySelector<HTMLButtonElement>(`[data-field="${field}"]`)
          ?.focus();
      }
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  // A popover opens under its button, lined up with the button's left edge; if
  // that would run off the right of the screen it lines up with the right edge
  // instead (buttons wrap onto a second row, so no fixed rule fits them all).
  useLayoutEffect(() => {
    const pop = desk.current?.querySelector<HTMLElement>(".tf-pop");
    if (!pop || !pop.parentElement) return;
    pop.style.left = "0";
    pop.style.right = "auto";
    const button = pop.parentElement.getBoundingClientRect();
    const room = document.documentElement.clientWidth - 16;
    if (button.left + pop.offsetWidth > room) {
      pop.style.left = "auto";
      pop.style.right = "0";
    }
  }, [open]);

  // ---- Phone sheet ----
  const [sheet, setSheet] = useState(false);
  const [draft, setDraft] = useState(local);
  // The sheet's date range may be half typed or reversed: then it cannot apply.
  const [dueInvalid, setDueInvalid] = useState(false);
  // A new key remounts the due editor, so "Clear all" empties its typed dates.
  const [dueReset, setDueReset] = useState(0);
  const [shown, setShown] = useState<
    { key: string; count: number | null } | null
  >(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (sheet && !element.open) element.showModal();
    if (!sheet && element.open) element.close();
  }, [sheet]);

  const draftKey = serialiseTaskQuery({ ...draft, page: 1 });
  useEffect(() => {
    if (!sheet || draftKey === serialiseTaskQuery({ ...local, page: 1 })) return;
    let current = true;
    const wait = setTimeout(async () => {
      try {
        const result = await countTasks(viewerId, draftKey, surface);
        if (current) {
          setShown({
            key: draftKey,
            count: result.status === "ok" ? result.count : null,
          });
        }
      } catch {
        if (current) setShown({ key: draftKey, count: null });
      }
    }, 200);
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [sheet, draftKey, local, viewerId, surface]);

  const unchanged = draftKey === serialiseTaskQuery({ ...local, page: 1 });
  const count = unchanged ? total : shown?.key === draftKey ? shown.count : undefined;

  const { usable, emptied } = splitUnusable(local, options);
  const groups = chipGroups(local, options, now);
  // Some of a field's values are usable and some are not: the unusable ones are
  // named in that field's own group, joined by "or" (S53 mockup state 7).
  const mixed = (field: (typeof groups)[number]["field"]) =>
    field !== "due" &&
    field !== "recurring" &&
    field !== "custom" &&
    partlyUsable(local, options, field);
  const chosen = filterCount(local);
  const customOn = Object.keys(local.cf).length;
  const wording = (from: TaskQuery, field: BarField) => {
    if (field === "due") return dueLabel(from, now) ?? "Any date";
    if (field === "repeats") return REPEAT_LABELS[repeatMode(from)].name;
    const ids = valuesOf(from, field);
    const names = options[field]
      .filter((option) => ids.includes(option.id))
      .map((option) => option.label);
    if (names.length === 0) return "Any";
    return names.length === 1 ? names[0] : `${names.length} selected`;
  };

  return (
    <div className="tf-bar" data-testid="filter-bar">
      <IgnoredNotice ignored={ignored} query={local} options={options} />
      <div className="tf-desk" ref={desk} role="group" aria-label="Filters">
        {fields.map((field) => {
          const ticked =
            field === "due"
              ? hasDue(local)
                ? 1
                : 0
              : field === "repeats"
                ? repeatMode(local) === "any"
                  ? 0
                  : 1
                : valuesOf(local, field).length;
          const expanded = open === field;
          return (
            <div className="tf-wrap" key={field}>
              <button
                type="button"
                className={ticked ? "tf-btn has" : "tf-btn"}
                aria-expanded={expanded}
                aria-haspopup="true"
                data-field={field}
                onClick={() => setOpen(expanded ? null : field)}
              >
                {barLabel(field)}
                {ticked > 0 && <span className="tf-n">{ticked}</span>}
                <Chevron />
              </button>
              {expanded && (
                <div
                  className={field === "due" ? "tf-pop due" : "tf-pop"}
                  role="group"
                  aria-label={`${barLabel(field)} filter`}
                >
                  {field === "due" ? (
                    <DueEditor
                      value={local}
                      where="popover"
                      now={now}
                      onCommit={(next) => go(withDue(local, next))}
                    />
                  ) : field === "repeats" ? (
                    <RepeatList
                      value={local}
                      onPick={(mode) => go(withRepeat(local, mode))}
                    />
                  ) : (
                    <OptionList
                      field={field}
                      options={options[field]}
                      selected={valuesOf(local, field)}
                      onToggle={(id) => go(toggleValue(local, field, id))}
                      onClear={() => go(withField(local, field, []))}
                    />
                  )}
                </div>
              )}
            </div>
          );
        })}
        {options.custom && (
          <div className="tf-wrap">
            <button
              type="button"
              className={customOn ? "tf-btn has" : "tf-btn"}
              aria-expanded={open === "custom"}
              aria-haspopup="true"
              data-field="custom"
              onClick={() => setOpen(open === "custom" ? null : "custom")}
            >
              Custom fields
              {customOn > 0 && <span className="tf-n">{customOn}</span>}
              <Chevron />
            </button>
            {open === "custom" && (
              <div className="tf-pop cf" role="group" aria-label="Custom fields filter">
                <CustomMenu
                  fields={options.custom}
                  value={local}
                  onApply={(next) => {
                    setOpen(null);
                    go(next);
                  }}
                />
              </div>
            )}
          </div>
        )}
      </div>

      <div className="tf-mob">
        <button
          type="button"
          className={chosen ? "tf-btn has" : "tf-btn"}
          onClick={() => {
            setDraft(local);
            setShown(null);
            setDueInvalid(false);
            setDueReset((n) => n + 1);
            setSheet(true);
          }}
        >
          <Funnel />
          Filters
          {chosen > 0 && <span className="tf-n">{chosen}</span>}
        </button>
      </div>

      <dialog
        ref={dialog}
        className="tf-sheet"
        aria-label="Filters"
        onClose={() => setSheet(false)}
      >
        {sheet && (
          <>
            <div className="tf-sheethead">
              <h2>Filters</h2>
              <button
                type="button"
                className="btn btn-secondary"
                aria-label="Close filters"
                onClick={() => setSheet(false)}
              >
                <Cross />
              </button>
            </div>
            <div className="tf-sheetbody">
              {fields.map((field) => (
                <details className="tf-acc" key={field}>
                  <summary>
                    {barLabel(field)}
                    <span className="tf-sum">
                      {field === "due" && dueInvalid
                        ? "Check the dates"
                        : wording(draft, field)}
                    </span>
                  </summary>
                  <div className="tf-accbody">
                    {field === "due" ? (
                      <DueEditor
                        key={dueReset}
                        value={draft}
                        where="sheet"
                        now={now}
                        onInvalid={setDueInvalid}
                        onCommit={(next) => setDraft(withDue(draft, next))}
                      />
                    ) : field === "repeats" ? (
                      <RepeatList
                        value={draft}
                        onPick={(mode) => setDraft(withRepeat(draft, mode))}
                      />
                    ) : (
                      <OptionList
                        field={field}
                        options={options[field]}
                        selected={valuesOf(draft, field)}
                        onToggle={(id) => setDraft(toggleValue(draft, field, id))}
                      />
                    )}
                  </div>
                </details>
              ))}
              {options.custom && (
                <details className="tf-acc" data-cf-sheet>
                  <summary>
                    Custom fields
                    <span className="tf-sum">
                      {Object.keys(draft.cf).length
                        ? `${Object.keys(draft.cf).length} on`
                        : options.custom.length === 0
                          ? "None defined yet"
                          : "Any"}
                    </span>
                  </summary>
                  <div className="tf-accbody">
                    {options.custom.length === 0 ? (
                      <p className="tf-plain">
                        None defined yet. An Admin can define fields in Settings,
                        Custom fields.
                      </p>
                    ) : (
                      options.custom
                        .filter((field) => !field.archived || field.inUse)
                        .map((field) => (
                          <details className="tf-acc tf-nested" key={field.id}>
                            <summary>
                              {field.name}
                              {field.archived ? " (archived)" : ""}
                              <span className="tf-sum">
                                {TYPE_LABELS[field.type]}
                              </span>
                            </summary>
                            <div className="tf-accbody">
                              <CustomEditor
                                key={`${field.id}-${dueReset}`}
                                field={field}
                                value={draft}
                                where="sheet"
                                onApply={setDraft}
                              />
                            </div>
                          </details>
                        ))
                    )}
                  </div>
                </details>
              )}
            </div>
            <div className="tf-sheetfoot">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setDraft(clearFilters(draft));
                  setDueInvalid(false);
                  setDueReset((n) => n + 1);
                }}
              >
                Clear all
              </button>
              <button
                type="button"
                className="btn btn-primary"
                aria-disabled={count === 0 || dueInvalid}
                onClick={() => {
                  if (count === 0 || dueInvalid) return;
                  setSheet(false);
                  go(draft);
                }}
              >
                {dueInvalid
                  ? "Fix the dates to apply"
                  : typeof count === "number"
                    ? `Show ${formatCount(count)} ${count === 1 ? "task" : "tasks"}`
                    : "Show tasks"}
              </button>
            </div>
          </>
        )}
      </dialog>

      {(groups.length > 0 || emptied.length > 0) && (
        <ul className="tf-chips" aria-label="Active filters">
          {groups.map((group) => (
            <li className="tf-group" key={group.fieldId ?? group.field}>
              <span className="tf-glabel">
                {group.archived && <ArchiveIcon />}
                {group.label}
              </span>
              {group.chips.map((chip, index) => (
                <span key={chip.id} style={{ display: "contents" }}>
                  {index > 0 && <span className="tf-or">or</span>}
                  <span
                    className={
                      group.field === "custom" ? "tf-chip tf-cfc" : "tf-chip"
                    }
                  >
                    <span>{chip.label}</span>
                    <button
                      type="button"
                      aria-label={
                        group.field === "custom"
                          ? `Remove ${group.label.replace(/ (contains)$/, "")} filter`
                          : `Remove ${group.label} ${chip.label}`
                      }
                      disabled={pending}
                      onClick={() =>
                        go(
                          group.field === "due"
                            ? withDue(local, {})
                            : group.field === "recurring"
                              ? withRepeat(local, "any")
                              : group.field === "custom"
                                ? withCustom(local, group.fieldId ?? "", null)
                                : toggleValue(local, group.field, chip.id),
                        )
                      }
                    >
                      <Cross />
                    </button>
                  </span>
                </span>
              ))}
              {mixed(group.field) && (
                <>
                  <span className="tf-or">or</span>
                  <UnusableChip
                    label={`Remove the ${group.label.toLowerCase()} filter you cannot use`}
                    disabled={pending}
                    onRemove={() =>
                      go(
                        withField(
                          local,
                          group.field as FilterField,
                          valuesOf(usable, group.field as FilterField),
                        ),
                      )
                    }
                  />
                </>
              )}
            </li>
          ))}
          {emptied.length > 0 && (
            <li className="tf-group">
              <UnusableChip
                label="Remove the filter you cannot use"
                disabled={pending}
                onRemove={() =>
                  go(emptied.reduce((next, field) => withField(next, field, []), local))
                }
              />
            </li>
          )}
          <li>
            <button
              type="button"
              className="tf-link"
              disabled={pending}
              onClick={() => go(clearFilters(local))}
            >
              Clear all
            </button>
          </li>
        </ul>
      )}
      {!failed && (plain || chosen > 0 || (groupTotal ?? 0) > 0) && (
        <p className="tf-count" aria-live="polite">
          {pending
            ? "Updating results..."
            : plain && chosen === 0 && !groupTotal
              ? `${formatCount(total)} ${total === 1 ? "task" : "tasks"}`
            : forcedEmpty
              ? "0 tasks"
              : groupTotal
                ? groupSummary(
                    total,
                    groupTotal,
                    chosen > 0 ? everything : null,
                    formatCount,
                  )
                : `${formatCount(total)} of ${formatCount(everything)} ${everything === 1 ? "task" : "tasks"} match`}
        </p>
      )}
    </div>
  );
}
