"use client";

// The rule form (E08 S66 mockups 2 to 7, 10 and 16): create, create from a task,
// create a similar rule, and edit. The "Next 5 dates" card is worked out here from
// the same date maths the engine runs, so it shows exactly the dates that will
// be made. The server checks every field again and has the last word.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  changedFields,
  dayOf,
  monthEndHint,
  previewRows,
  previewSummary,
  scheduleOfState,
  scheduleWords,
  stateToInput,
  summaryWords,
  WEEKDAYS_SHORT,
  type ChangedField,
  type CustomUnit,
  type RepeatKind,
  type RuleFormState,
} from "@/lib/recurrence-view";
import { CHECKLIST_MAX_ITEMS, CHECKLIST_TEXT_MAX } from "@/lib/checklist";
import { dueWords } from "@/lib/recurrence-view";
import { mayOwn, PRIORITIES, PRIORITY_LABELS, type OwnerChoice } from "@/lib/task";
import { AlertIcon, InfoIcon } from "../_components/state-icons";
import { saveRule, type SavedRule } from "./actions";
import { NextDates } from "./next-dates";

const KINDS: [RepeatKind, string][] = [
  ["daily", "Daily"],
  ["weekly", "Weekly"],
  ["monthly", "Monthly"],
  ["custom", "Custom"],
];

/** The field's id on the page, for the summary's links and the message's aria. */
const FIELD_ID: Record<string, string> = {
  title: "rc-title",
  clientId: "rc-clientId",
  ownerId: "rc-ownerId",
  priority: "rc-priority",
  dueOffsetDays: "rc-due",
  checklist: "rc-checklist",
  freq: "rc-kind",
  interval: "rc-every",
  weekdays: "rc-days",
  dayOfMonth: "rc-dom",
  startDate: "rc-start",
  endDate: "rc-end",
  projectId: "rc-title",
};

const DUE_CHOICES = [0, 1, 2, 3, 4, 5, 6, 7, 10, 14, 21, 28, 30];

type Phase =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "failed" }
  | { kind: "denied" }
  | { kind: "stopped"; id: string }
  | { kind: "full" };

export interface RuleFormProps {
  screen: string;
  mode: "create" | "edit";
  ruleId: string | null;
  initial: RuleFormState;
  clients: { id: string; name: string }[];
  owners: OwnerChoice[];
  today: string;
  clientLocked: boolean;
  startLocked: boolean;
  previewFrom: string | null;
  weekdaysKept: number[] | null;
  /** Where Cancel and "Back" go. */
  backHref: string;
  clientName: string | null;
}

export function RuleForm({
  screen,
  mode,
  ruleId,
  initial,
  clients,
  owners,
  today,
  clientLocked,
  startLocked,
  previewFrom,
  weekdaysKept,
  backHref,
  clientName,
}: RuleFormProps) {
  const router = useRouter();
  const [state, setState] = useState<RuleFormState>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const summary = useRef<HTMLDivElement>(null);
  const failure = useRef<HTMLDivElement>(null);
  const [tries, setTries] = useState(0);
  const saving = phase.kind === "saving";
  const locked = phase.kind === "denied" || phase.kind === "stopped";
  const edit = mode === "edit";

  const set = <K extends keyof RuleFormState>(key: K, value: RuleFormState[K]) =>
    setState((current) => ({ ...current, [key]: value }));
  /** A field being edited clears its message and the summary's line for it. */
  const clear = (...keys: string[]) =>
    setErrors((current) => {
      if (!keys.some((key) => key in current)) return current;
      const next = { ...current };
      for (const key of keys) delete next[key];
      return next;
    });

  useEffect(() => {
    if (Object.keys(errors).length > 0 && tries > 0) summary.current?.focus();
    // Only when a save has just failed its checks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tries]);
  useEffect(() => {
    if (phase.kind === "failed" || phase.kind === "denied") failure.current?.focus();
  }, [phase]);

  const kept = startLocked && weekdaysKept ? weekdaysKept : undefined;
  const schedule = useMemo(() => scheduleOfState(state, kept), [state, kept]);
  const offset = Number(state.dueOffset.trim() === "" ? 0 : state.dueOffset);
  const dueOffset = Number.isInteger(offset) && offset >= 0 ? offset : 0;
  const rows = useMemo(() => {
    if (!schedule) return [];
    const from = edit && previewFrom ? dayOf(previewFrom)! : schedule.startDate;
    return previewRows(schedule, dueOffset, from);
  }, [schedule, dueOffset, edit, previewFrom]);
  const owner = owners.find((one) => one.id === state.ownerId);
  const changed: Set<ChangedField> = edit ? changedFields(state, initial) : new Set();

  const chosenOwners = owners.filter(
    (one) => state.clientId === "" ? false : mayOwn(one, state.clientId) || one.id === initial.ownerId,
  );
  const dueChoices = [...new Set([...DUE_CHOICES, dueOffset])].sort((a, b) => a - b);
  const day = Number(state.dayOfMonth);
  const hint = state.kind === "monthly" ? monthEndHint(day) : null;

  async function submit() {
    if (saving || locked) return;
    setPhase({ kind: "saving" });
    setErrors({});
    let result: SavedRule;
    try {
      result = await saveRule(screen, ruleId, stateToInput(state, kept));
    } catch {
      setPhase({ kind: "failed" });
      return;
    }
    switch (result.status) {
      case "ok":
        // Stay "saving" while the page changes.
        router.push(`/recurring/${result.id}?saved=${edit ? "edited" : "created"}`);
        return;
      case "invalid":
        setErrors(result.errors);
        setPhase({ kind: "idle" });
        setTries((n) => n + 1);
        return;
      case "denied":
        setPhase({ kind: "denied" });
        return;
      case "stopped":
        setPhase({ kind: "stopped", id: ruleId ?? "" });
        return;
      case "full":
        setPhase({ kind: "full" });
        return;
      default:
        // stale or failed
        setPhase({ kind: "failed" });
    }
  }

  const count = Object.keys(errors).length;
  const tag = (field: ChangedField) =>
    changed.has(field) ? <span className="rc-diff">Changed</span> : null;
  const err = (key: string, id: string) =>
    errors[key] ? (
      <p className="rc-err" id={`${id}-e`}>
        {errors[key]}
      </p>
    ) : null;
  const bad = (key: string) => (errors[key] ? true : undefined);
  const described = (key: string, id: string, ...more: string[]) =>
    [errors[key] ? `${id}-e` : null, ...more].filter(Boolean).join(" ") || undefined;

  return (
    <form
      className="rc-layout"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="rc-alerts">
        {count > 0 && (
          <div
            className="rc-alert error"
            role="alert"
            tabIndex={-1}
            ref={summary}
          >
            <AlertIcon />
            <div>
              <p>
                <strong>
                  {edit ? "The changes were not saved" : "The rule was not saved"}. Fix {count}{" "}
                  {count === 1 ? "thing" : "things"}.
                </strong>
              </p>
              <ul>
                {Object.entries(errors).map(([key, message]) => (
                  <li key={key}>
                    <a href={`#${FIELD_ID[key] ?? "rc-title"}`}>{summaryWords(message)}</a>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
        {phase.kind === "failed" && (
          <div className="rc-alert error" role="alert" tabIndex={-1} ref={failure}>
            <AlertIcon />
            <div>
              <p>
                <strong>We couldn&apos;t save the rule.</strong> Nothing was changed
                and no task was created. Check your connection and try again.
              </p>
              <button
                className="btn btn-secondary btn-small"
                type="button"
                onClick={() => void submit()}
              >
                Try again
              </button>
            </div>
          </div>
        )}
        {phase.kind === "denied" && (
          <div className="rc-alert error" role="alert" tabIndex={-1} ref={failure}>
            <AlertIcon />
            <div>
              <p>
                <strong>You can&apos;t change this rule.</strong>{" "}
                {clientName ? `Your access to ${clientName} was changed, so only` : "Only"} an
                Admin or its Manager can {edit ? "edit or stop" : "set up"} a rule. Nothing was saved.
              </p>
              <Link className="btn btn-secondary btn-small" href={backHref}>
                {edit ? "Back to the rule" : "Back"}
              </Link>
            </div>
          </div>
        )}
        {phase.kind === "stopped" && (
          <div className="rc-alert error" role="alert">
            <AlertIcon />
            <div>
              <p>
                <strong>This rule was stopped.</strong> A stopped rule cannot be changed.
                Nothing was saved.
              </p>
              <Link className="btn btn-secondary btn-small" href={backHref}>
                Back to the rule
              </Link>
            </div>
          </div>
        )}
        {phase.kind === "full" && (
          <div className="rc-alert error" role="alert">
            <AlertIcon />
            <div>
              <p>
                <strong>The workspace has the most rules it can have.</strong> Stop a
                rule you no longer need, then try again. Nothing was saved.
              </p>
            </div>
          </div>
        )}
        {edit && (
          <div className="rc-alert info" id="rc-note">
            <InfoIcon />
            <div>
              <p>
                <strong>Changes apply to future tasks only.</strong> Tasks already
                created stay exactly as they are, open or done. The new schedule counts
                from tomorrow.
              </p>
            </div>
          </div>
        )}
      </div>

      <fieldset className="rc-cards" disabled={saving || locked}>
        <div className="rc-card">
          <h2>Task template</h2>
          <div className="rc-field">
            <label htmlFor="rc-title">
              Title {tag("title")}
            </label>
            <input
              className="rc-input"
              id="rc-title"
              value={state.title}
              maxLength={200}
              aria-invalid={bad("title")}
              aria-describedby={described("title", "rc-title", "rc-title-h")}
              onChange={(event) => {
                set("title", event.target.value);
                clear("title");
              }}
            />
            <p className="rc-hint" id="rc-title-h">
              Each new task gets this title. Dates are not added to it.
            </p>
            {err("title", "rc-title")}
          </div>
          <div className="rc-row2">
            <div className="rc-field">
              <label htmlFor="rc-clientId">Client</label>
              <select
                className="rc-select"
                id="rc-clientId"
                value={state.clientId}
                disabled={clientLocked}
                aria-invalid={bad("clientId")}
                aria-describedby={described("clientId", "rc-clientId", clientLocked ? "rc-client-h" : "")}
                onChange={(event) => {
                  const clientId = event.target.value;
                  setState((current) => {
                    // The owner stays only if they may own this client's tasks.
                    const keep = owners.find((one) => one.id === current.ownerId);
                    return {
                      ...current,
                      clientId,
                      ownerId: keep && clientId && mayOwn(keep, clientId) ? current.ownerId : "",
                    };
                  });
                  clear("clientId", "ownerId");
                }}
              >
                {state.clientId === "" && <option value="">Choose a client</option>}
                {clients.map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.name}
                  </option>
                ))}
              </select>
              {clientLocked && (
                <p className="rc-hint" id="rc-client-h">
                  The client can&apos;t be changed on an existing rule. Stop it and create a new one.
                </p>
              )}
              {err("clientId", "rc-clientId")}
            </div>
            <div className="rc-field">
              <label htmlFor="rc-ownerId">
                Owner {tag("ownerId")}
              </label>
              <select
                className="rc-select"
                id="rc-ownerId"
                value={state.ownerId}
                aria-invalid={bad("ownerId")}
                aria-describedby={described("ownerId", "rc-ownerId")}
                onChange={(event) => {
                  set("ownerId", event.target.value);
                  clear("ownerId");
                }}
              >
                <option value="">Choose an owner</option>
                {chosenOwners.map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.name}
                    {one.guest ? " (Guest)" : ""}
                  </option>
                ))}
              </select>
              {changed.has("ownerId") && (
                <p className="rc-hint">
                  Was {owners.find((one) => one.id === initial.ownerId)?.name ?? "someone else"}.
                </p>
              )}
              {err("ownerId", "rc-ownerId")}
            </div>
          </div>
          <div className="rc-row2">
            <div className="rc-field">
              <label htmlFor="rc-priority">
                Priority {tag("priority")}
              </label>
              <select
                className="rc-select"
                id="rc-priority"
                value={state.priority}
                aria-invalid={bad("priority")}
                onChange={(event) => {
                  set("priority", event.target.value as RuleFormState["priority"]);
                  clear("priority");
                }}
              >
                {PRIORITIES.map((value) => (
                  <option key={value} value={value}>
                    {PRIORITY_LABELS[value]}
                  </option>
                ))}
              </select>
              {err("priority", "rc-priority")}
            </div>
            <div className="rc-field">
              <label htmlFor="rc-due">
                Due date {tag("dueOffset")}
              </label>
              <select
                className="rc-select"
                id="rc-due"
                value={String(dueOffset)}
                aria-invalid={bad("dueOffsetDays")}
                onChange={(event) => {
                  set("dueOffset", event.target.value);
                  clear("dueOffsetDays");
                }}
              >
                {dueChoices.map((value) => (
                  <option key={value} value={value}>
                    {dueWords(value)}
                  </option>
                ))}
              </select>
              {err("dueOffsetDays", "rc-due")}
            </div>
          </div>
          <fieldset className="rc-field rc-checklist" id="rc-checklist" tabIndex={-1}>
            <legend>Checklist {tag("checklist")}</legend>
            {state.checklist.length > 0 && (
              <ul className="rc-chk">
                {state.checklist.map((text, index) => (
                  <li key={index}>
                    <input
                      className="rc-input"
                      aria-label={`Checklist item ${index + 1}`}
                      value={text}
                      maxLength={CHECKLIST_TEXT_MAX}
                      onChange={(event) => {
                        set(
                          "checklist",
                          state.checklist.map((one, i) => (i === index ? event.target.value : one)),
                        );
                        clear("checklist");
                      }}
                    />
                    <button
                      className="rc-x"
                      type="button"
                      aria-label={`Remove item ${index + 1}`}
                      onClick={() => {
                        set(
                          "checklist",
                          state.checklist.filter((_, i) => i !== index),
                        );
                        clear("checklist");
                      }}
                    >
                      &times;
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button
              className="btn btn-secondary btn-small"
              type="button"
              disabled={state.checklist.length >= CHECKLIST_MAX_ITEMS}
              onClick={() => set("checklist", [...state.checklist, ""])}
            >
              Add item
            </button>
            <p className="rc-hint">
              Every new task starts with these items unticked. Each task&apos;s checklist is
              then its own.
            </p>
            {err("checklist", "rc-checklist")}
          </fieldset>
        </div>

        <div className="rc-card">
          <h2>Schedule</h2>
          <fieldset className="rc-field" id="rc-kind">
            <legend>
              Repeats {tag("schedule")}
            </legend>
            <div className="rc-seg" role="radiogroup" aria-label="Repeats">
              {KINDS.map(([value, label]) => (
                <label key={value}>
                  <input
                    type="radio"
                    name="rc-kind"
                    value={value}
                    checked={state.kind === value}
                    onChange={() => {
                      set("kind", value);
                      clear("freq", "interval", "weekdays", "dayOfMonth");
                    }}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            {state.kind === "daily" && (
              <p className="rc-hint">
                A task is created every day, including weekends and holidays.
              </p>
            )}
            {changed.has("schedule") && (
              <p className="rc-hint">
                Was: {scheduleWords({
                  freq: initialSchedule(initial)?.freq ?? "WEEKLY",
                  interval: initialSchedule(initial)?.interval ?? 1,
                  weekdays: initialSchedule(initial)?.weekdays ?? [],
                  dayOfMonth: initialSchedule(initial)?.dayOfMonth ?? null,
                  startDate: dayOf(initial.startDate) ?? new Date(0),
                })}.
              </p>
            )}
            {err("freq", "rc-kind")}
          </fieldset>

          {state.kind === "weekly" && (
            <fieldset className="rc-field" id="rc-days" tabIndex={-1}>
              <legend>On these days</legend>
              <div className="rc-days">
                {WEEKDAYS_SHORT.map((name, index) => {
                  const value = index + 1;
                  return (
                    <label className="rc-day" key={name}>
                      <input
                        type="checkbox"
                        checked={state.weekdays.includes(value)}
                        onChange={() => {
                          set(
                            "weekdays",
                            state.weekdays.includes(value)
                              ? state.weekdays.filter((d) => d !== value)
                              : [...state.weekdays, value].sort((a, b) => a - b),
                          );
                          clear("weekdays");
                        }}
                      />
                      <span>{name}</span>
                    </label>
                  );
                })}
              </div>
              <p className="rc-hint">Weeks start on Monday. Pick one or more days.</p>
              {err("weekdays", "rc-days")}
            </fieldset>
          )}

          {state.kind === "custom" && (
            <div className="rc-field">
              <label htmlFor="rc-every">Every</label>
              <div className="rc-row3">
                <input
                  className="rc-input"
                  id="rc-every"
                  inputMode="numeric"
                  aria-label="Number"
                  value={state.every}
                  aria-invalid={bad("interval")}
                  aria-describedby={described("interval", "rc-every", "rc-every-h")}
                  onChange={(event) => {
                    set("every", event.target.value);
                    clear("interval");
                  }}
                />
                <select
                  className="rc-select"
                  aria-label="Unit"
                  value={state.unit}
                  onChange={(event) => set("unit", event.target.value as CustomUnit)}
                >
                  <option value="days">days</option>
                  <option value="weeks">weeks</option>
                  <option value="months">months</option>
                </select>
              </div>
              <p className="rc-hint" id="rc-every-h">
                Choose days, weeks or months.
                {rows.length >= 3 &&
                  ` Counted from the start date: ${rows
                    .slice(0, 3)
                    .map((row) => row.date.split(" ").slice(1, 3).join(" "))
                    .join(", ")} and so on.`}
              </p>
              {err("interval", "rc-every")}
            </div>
          )}

          {state.kind === "monthly" && (
            <div className="rc-field">
              <label htmlFor="rc-dom">Day of the month</label>
              <input
                className="rc-input"
                id="rc-dom"
                inputMode="numeric"
                value={state.dayOfMonth}
                aria-invalid={bad("dayOfMonth")}
                aria-describedby={described("dayOfMonth", "rc-dom", hint ? "rc-dom-h" : "")}
                onChange={(event) => {
                  set("dayOfMonth", event.target.value);
                  clear("dayOfMonth");
                }}
              />
              {err("dayOfMonth", "rc-dom")}
              {hint && (
                <div className="rc-alert warn" id="rc-dom-h">
                  <div>
                    <p>
                      <strong>{hint.lead}</strong> {hint.rest}
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="rc-row2">
            <div className="rc-field">
              <label htmlFor="rc-start">Starts</label>
              <input
                className="rc-input"
                id="rc-start"
                type="date"
                value={state.startDate}
                min={startLocked ? undefined : today}
                disabled={startLocked}
                aria-invalid={bad("startDate")}
                aria-describedby={described("startDate", "rc-start", "rc-start-h")}
                onChange={(event) => {
                  set("startDate", event.target.value);
                  clear("startDate", "endDate");
                  // A weekly rule follows its start date's weekday until changed.
                  const date = dayOf(event.target.value);
                  if (date && state.kind === "weekly" && state.weekdays.length === 0) {
                    set("weekdays", [((date.getUTCDay() + 6) % 7) + 1]);
                  }
                }}
              />
              <p className="rc-hint" id="rc-start-h">
                {startLocked
                  ? "The start date is fixed once tasks exist."
                  : "The first task is created on this date."}
              </p>
              {err("startDate", "rc-start")}
            </div>
            <div className="rc-field">
              <label htmlFor="rc-end">
                Ends (optional) {tag("endDate")}
              </label>
              <input
                className="rc-input"
                id="rc-end"
                type="date"
                value={state.endDate}
                aria-invalid={bad("endDate")}
                aria-describedby={described("endDate", "rc-end", "rc-end-h")}
                onChange={(event) => {
                  set("endDate", event.target.value);
                  clear("endDate");
                }}
              />
              <p className="rc-hint" id="rc-end-h">
                Leave empty to repeat until you stop it.
              </p>
              {err("endDate", "rc-end")}
            </div>
          </div>
          <p className="rc-tz">
            Dates use Asia/Kolkata (IST). Weeks start on Monday. Holidays and weekends are
            not skipped unless you leave that day unticked.
          </p>
        </div>
      </fieldset>

      <div className="rc-previewcell">
        <NextDates
          title={edit ? "Next 5 dates (new schedule)" : "Next 5 dates"}
          invalid={!schedule}
          summary={
            !schedule
              ? "Fix the highlighted fields to see the dates."
              : edit
                ? `${scheduleWords(schedule)}${owner ? `, owner ${owner.name}` : ""}.`
                : previewSummary(schedule)
          }
          rows={rows}
          foot={
            !schedule
              ? null
              : edit
                ? rows[0]
                  ? `The new schedule counts from tomorrow, so today is never listed. ${rows[0].date} is the next task.`
                  : null
                : owner
                  ? `Owner ${owner.name} on every task. If the owner is deactivated on a day, that day is skipped and an Admin is told.`
                  : "If the owner is deactivated on a day, that day is skipped and an Admin is told."
          }
        />
      </div>

      <div className="rc-formfoot">
        <button
          className="btn btn-primary"
          type="submit"
          aria-disabled={saving || locked || undefined}
          aria-busy={saving || undefined}
        >
          {saving && <span className="rc-spin" aria-hidden="true" />}
          {saving ? "Saving" : edit ? "Save changes" : "Save rule"}
        </button>
        {saving || locked ? (
          <button className="btn btn-secondary" type="button" aria-disabled="true">
            Cancel
          </button>
        ) : (
          <Link className="btn btn-secondary" href={backHref}>
            Cancel
          </Link>
        )}
        {saving && (
          <span role="status" className="rc-hint rc-saving">
            Saving the rule
          </span>
        )}
      </div>
    </form>
  );
}

/** The stored rule's schedule, as the form's initial state describes it. */
function initialSchedule(initial: RuleFormState) {
  return scheduleOfState(initial);
}
