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
  ignoredNotice,
  splitUnusable,
  toggleValue,
  valuesOf,
  withDue,
  withField,
  type FilterField,
  type FilterOptions,
} from "@/lib/task-filters";
import { keepView } from "@/lib/saved-views";
import { groupSummary } from "@/lib/task-groups";
import {
  serialiseTaskQuery,
  taskQueryHref,
  type TaskQuery,
} from "@/lib/task-query";
import { DueEditor } from "./due-editor";
import { countTasks } from "./filter-actions";

/** The bar, left to right: the due date sits between Priority and Approval. */
const BAR = [
  "clients",
  "projects",
  "assignees",
  "assignedBy",
  "statuses",
  "priorities",
  "due",
  "approvals",
  "tags",
] as const;
export type BarField = (typeof BAR)[number];
const barLabel = (field: BarField) =>
  field === "due" ? "Due date" : FIELD_LABELS[field];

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
  const [open, setOpen] = useState<BarField | null>(null);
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

  const { unusable } = splitUnusable(local, options);
  const groups = chipGroups(local, options, now);
  const chosen = filterCount(local);
  const wording = (from: TaskQuery, field: BarField) => {
    if (field === "due") return dueLabel(from, now) ?? "Any date";
    const ids = valuesOf(from, field);
    const names = options[field]
      .filter((option) => ids.includes(option.id))
      .map((option) => option.label);
    if (names.length === 0) return "Any";
    return names.length === 1 ? names[0] : `${names.length} selected`;
  };

  return (
    <div className="tf-bar" data-testid="filter-bar">
      {ignored.length > 0 && (
        <div className="alert alert-info tf-notice">
          <strong>{ignoredNotice(ignored, chosen > 0).headline}</strong>{" "}
          {ignoredNotice(ignored, chosen > 0).detail}
        </div>
      )}
      <div className="tf-desk" ref={desk} role="group" aria-label="Filters">
        {fields.map((field) => {
          const ticked =
            field === "due" ? (hasDue(local) ? 1 : 0) : valuesOf(local, field).length;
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

      {(groups.length > 0 || unusable > 0) && (
        <ul className="tf-chips" aria-label="Active filters">
          {groups.map((group) => (
            <li className="tf-group" key={group.field}>
              <span className="tf-glabel">{group.label}</span>
              {group.chips.map((chip, index) => (
                <span key={chip.id} style={{ display: "contents" }}>
                  {index > 0 && <span className="tf-or">or</span>}
                  <span className="tf-chip">
                    <span>{chip.label}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${group.label} ${chip.label}`}
                      disabled={pending}
                      onClick={() =>
                        go(
                          group.field === "due"
                            ? withDue(local, {})
                            : toggleValue(local, group.field, chip.id),
                        )
                      }
                    >
                      <Cross />
                    </button>
                  </span>
                </span>
              ))}
            </li>
          ))}
          {unusable > 0 && (
            <li className="tf-group">
              <span className="tf-chip warn">
                <span>A filter you cannot use</span>
                <button
                  type="button"
                  aria-label="Remove the filter you cannot use"
                  disabled={pending}
                  onClick={() => go(splitUnusable(local, options).usable)}
                >
                  <Cross />
                </button>
              </span>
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
      {!failed && (chosen > 0 || (groupTotal ?? 0) > 0) && (
        <p className="tf-count" aria-live="polite">
          {pending
            ? "Updating results..."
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
