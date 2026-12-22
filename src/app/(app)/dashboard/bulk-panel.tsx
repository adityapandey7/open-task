"use client";

// The bulk bar, its confirmation, the phone sheet and the result panel (S54
// mockup). One change at a time; Apply stays off, with its reason in view, until
// there is a value. The request is one call; the server decides for each task.
import { unstable_rethrow, useRouter } from "next/navigation";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  applyBlocker,
  datesChange,
  reasonHint,
  reasonTitle,
  taskCount,
  type BulkChange,
  type DateChoice,
  type DateMode,
  type Skipped,
} from "@/lib/bulk-edit";
import type { BulkOptions } from "@/server/work/bulk";
import { Busy } from "../../_components/ui";
import { AlertIcon, TickIcon, WarnIcon } from "../_components/state-icons";
import { Modal } from "../people/modal";
import { applyBulk } from "./actions";
import type { BulkRow } from "./bulk-state";

/** What the last request did, shown until it is dismissed or the list changes. */
export interface Report {
  tone: "ok" | "warn" | "bad";
  heading: string;
  text: string;
  updated: string[];
  skipped: Skipped[];
  /** The words under an updated row. */
  updatedText: string;
  /** Offer Reload list (a task moved on, or the outcome is not known). */
  reload: boolean;
}

type Kind = BulkChange["kind"];

const KINDS: { kind: Kind; label: string }[] = [
  { kind: "status", label: "Status" },
  { kind: "assignee", label: "Assignee" },
  { kind: "dates", label: "Dates" },
];

const NO_DATE: DateChoice = { mode: "keep", value: "" };

const ROLE_LABEL: Record<string, string> = {
  ADMIN: "Admin",
  MANAGER: "Manager",
  MEMBER: "Member",
  GUEST: "Guest",
};

const MODE_LABEL: Record<DateMode, string> = {
  keep: "No change",
  set: "Set to a date",
  clear: "Clear the date",
};

function usePhone() {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia("(max-width: 760px)");
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => window.matchMedia("(max-width: 760px)").matches,
    () => false,
  );
}

/** A phone's bottom sheet: a modal dialog, open for as long as it is rendered. */
function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const heading = useId();
  useEffect(() => {
    if (dialog && !dialog.open) dialog.showModal();
  }, [dialog]);
  return (
    <dialog
      className="sheetdlg"
      ref={setDialog}
      aria-labelledby={heading}
      onClose={onClose}
    >
      <div className="sheethead">
        <h2 id={heading}>{title}</h2>
        <button
          className="btn btn-secondary btn-small"
          type="button"
          onClick={() => dialog?.close()}
        >
          Close
        </button>
      </div>
      <div className="sheetbody">{children}</div>
    </dialog>
  );
}

export function BulkPanel({
  viewerId,
  rows,
  chosen,
  options,
  report,
  busy,
  cleared,
  onBusy,
  onReport: sendReport,
  onDismissCleared,
  onClear,
  onChoose,
}: {
  viewerId: string;
  rows: BulkRow[];
  /** The keys of the rows chosen, in list order. */
  chosen: string[];
  options: BulkOptions;
  report: Report | null;
  busy: boolean;
  /** The list changed under a selection, which was dropped. */
  cleared: boolean;
  onBusy: (busy: boolean) => void;
  onReport: (report: Report | null) => void;
  onDismissCleared: () => void;
  onClear: () => void;
  onChoose: (keys: string[]) => void;
}) {
  const router = useRouter();
  const phone = usePhone();
  const ids = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [kind, setKind] = useState<Kind>("status");
  const [statusId, setStatusId] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [start, setStart] = useState<DateChoice>(NO_DATE);
  const [due, setDue] = useState<DateChoice>(NO_DATE);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [sheet, setSheet] = useState(false);
  // What a request left is shown on the page, so a phone's sheet makes way.
  const onReport = (next: Report | null) => {
    if (next) setSheet(false);
    sendReport(next);
  };

  // After a request the panel is what a screen reader should hear.
  useEffect(() => {
    if (report) heading.current?.focus();
  }, [report]);

  const byKey = new Map(rows.map((row) => [row.key, row]));
  const count = chosen.length;
  const blocker = applyBlocker(kind, { statusId, ownerId, start, due });
  const status = options.statuses.find((s) => s.id === statusId);

  function currentChange(): BulkChange | null {
    if (kind === "status") return statusId ? { kind, statusId } : null;
    if (kind === "assignee") return ownerId ? { kind, ownerId } : null;
    return datesChange(start, due);
  }

  function updatedText(): string {
    if (kind === "status") return `Updated to ${status?.name ?? "the new status"}`;
    if (kind === "assignee") {
      const owner = options.owners.find((o) => o.id === ownerId);
      return `Assigned to ${owner?.label ?? "the new owner"}`;
    }
    return "Dates updated";
  }

  async function apply(confirmed: boolean) {
    const change = currentChange();
    if (!change || busy || count === 0) return;
    const items = chosen.flatMap((key) => {
      const row = byKey.get(key);
      return row ? [{ key, version: row.version }] : [];
    });
    setProblem(null);
    onBusy(true);
    try {
      const result = await applyBulk(viewerId, items, change, confirmed);
      switch (result.status) {
        case "stale":
        case "denied":
          window.location.reload();
          return;
        case "failed":
          onReport(unknownOutcome(count));
          break;
        case "needs-confirmation":
          setConfirming(true);
          break;
        case "too-many":
          onReport({
            tone: "bad",
            heading: "Too many tasks selected",
            text: `Choose ${result.max} tasks or fewer.`,
            updated: [],
            skipped: [],
            updatedText: "",
            reload: false,
          });
          break;
        case "invalid":
          setProblem(
            result.errors.dueDate ??
              result.errors.startDate ??
              "Enter a valid date.",
          );
          break;
        case "unavailable":
          onReport({
            tone: "bad",
            heading: "That status is no longer available",
            text: "Nothing was changed. Reload the list to see the current statuses.",
            updated: [],
            skipped: [],
            updatedText: "",
            reload: true,
          });
          break;
        case "ok": {
          const { updated, skipped } = result;
          const mixed = skipped.length > 0;
          onReport({
            tone: mixed ? "warn" : "ok",
            heading: !mixed
              ? `${taskCount(updated.length)} updated`
              : updated.length > 0
                ? `${taskCount(updated.length)} updated, ${skipped.length} skipped`
                : `No tasks were updated. ${skipped.length} skipped`,
            text: !mixed
              ? "Each change is logged in the task's activity as made from the app."
              : updated.length > 0
                ? "Updated tasks were logged. Skipped tasks were not changed, because each task is checked on its own."
                : "Nothing was changed, because each task is checked on its own.",
            updated,
            skipped,
            updatedText: updatedText(),
            reload: skipped.some((s) => s.reason === "changed"),
          });
          onClear();
          break;
        }
      }
    } catch (error) {
      unstable_rethrow(error); // The redirect to sign in.
      onReport(unknownOutcome(count));
    }
    onBusy(false);
  }

  const apply$ = (confirmed: boolean) => void apply(confirmed);

  function press() {
    if (blocker || busy) return;
    if (kind === "status" && status?.completed) setConfirming(true);
    else apply$(false);
  }

  const hint = blocker ?? problem;
  const hintId = `${ids}-hint`;
  const hintLine = hint && (
    <p className="hint-line" id={hintId}>
      {/* Dates name a problem to fix; the others only say what comes next. */}
      {(kind === "dates" || !blocker) && <AlertIcon />}
      {hint}
    </p>
  );
  const applyLabel = `Apply to ${taskCount(count)}`;
  const applyButton = (
    <button
      className={busy || blocker === null ? "btn btn-primary" : "btn btn-primary held"}
      type="button"
      disabled={busy || blocker !== null}
      aria-describedby={blocker ? hintId : undefined}
      onClick={press}
    >
      {busy ? <Busy>Applying to {taskCount(count)}</Busy> : applyLabel}
    </button>
  );

  const controls = (
    <>
      <fieldset className="bwhat" disabled={busy}>
        <legend>What to change</legend>
        <div className="seg">
          {KINDS.map((item) => (
            <label key={item.kind} className={kind === item.kind ? "on" : undefined}>
              <input
                type="radio"
                name={`${ids}-kind`}
                checked={kind === item.kind}
                onChange={() => {
                  setKind(item.kind);
                  setProblem(null);
                }}
              />
              {item.label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="bval">
        {kind === "status" && (
          <div className="f">
            <label htmlFor={`${ids}-status`}>New status</label>
            <select
              id={`${ids}-status`}
              value={statusId}
              disabled={busy}
              onChange={(event) => setStatusId(event.target.value)}
            >
              <option value="">Choose a status</option>
              {options.statuses.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {kind === "assignee" && (
          <div className="f">
            <label htmlFor={`${ids}-owner`}>New assignee</label>
            <select
              id={`${ids}-owner`}
              value={ownerId}
              disabled={busy}
              onChange={(event) => setOwnerId(event.target.value)}
            >
              <option value="">Choose a person</option>
              {options.owners.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label} ({ROLE_LABEL[o.role] ?? o.role})
                </option>
              ))}
            </select>
          </div>
        )}
        {kind === "dates" &&
          (
            [
              ["Start date", start, setStart, "start"],
              ["Due date", due, setDue, "due"],
            ] as const
          ).map(([label, choice, set, name]) => (
            <div className="f dategroup" key={name}>
              <label htmlFor={`${ids}-${name}`}>{label}</label>
              <div className="dateline">
                <select
                  id={`${ids}-${name}`}
                  value={choice.mode}
                  disabled={busy}
                  onChange={(event) =>
                    set({ ...choice, mode: event.target.value as DateMode })
                  }
                >
                  {(Object.keys(MODE_LABEL) as DateMode[]).map((mode) => (
                    <option key={mode} value={mode}>
                      {MODE_LABEL[mode]}
                    </option>
                  ))}
                </select>
                {choice.mode === "set" && (
                  <input
                    type="date"
                    aria-label={`${label} to set`}
                    value={choice.value}
                    disabled={busy}
                    aria-invalid={choice.value === "" ? true : undefined}
                    aria-describedby={hint ? hintId : undefined}
                    onChange={(event) =>
                      set({ ...choice, value: event.target.value })
                    }
                  />
                )}
              </div>
            </div>
          ))}
      </div>
    </>
  );

  const listed = chosen.slice(0, 5);
  return (
    <>
      {cleared && (
        <div className="alert alert-info bulknote" role="status">
          <span>
            Selection cleared because the list changed. Choose rows again to
            edit them.
          </span>
          <button
            className="btn btn-secondary btn-small"
            type="button"
            onClick={onDismissCleared}
          >
            Dismiss
          </button>
        </div>
      )}
      {report && (
        <section className={`result ${report.tone}`} aria-labelledby={`${ids}-rh`}>
          <h4 id={`${ids}-rh`} ref={heading} tabIndex={-1}>
            {report.tone === "ok" ? <TickIcon /> : <WarnIcon />}
            <span>{report.heading}</span>
          </h4>
          <p>{report.text}</p>
          {report.skipped.length > 0 && (
            <ul className="skips" aria-label="Skipped tasks">
              {report.skipped.map((skip) => {
                const { key } = skip;
                const row = byKey.get(key);
                return (
                  <li key={key} data-key={key}>
                    <span className="tid">{key}</span>
                    <span className="t">
                      {row?.title ?? "This task"}
                      {row?.client && <small>{row.client}</small>}
                    </span>
                    <span className="why">
                      <strong>{reasonTitle(skip)}</strong>
                      <span>{reasonHint(skip)}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="ract">
            {report.skipped.length > 0 && (
              <button
                className="btn btn-primary btn-small"
                type="button"
                disabled={busy}
                onClick={() => onChoose(report.skipped.map((s) => s.key))}
              >
                {report.skipped.length === 1
                  ? "Select the skipped task"
                  : `Select the ${report.skipped.length} skipped tasks`}
              </button>
            )}
            {report.reload && (
              <button
                className="btn btn-secondary btn-small"
                type="button"
                onClick={() => router.refresh()}
              >
                Reload list
              </button>
            )}
            <button
              className="btn btn-secondary btn-small"
              type="button"
              onClick={() => onReport(null)}
            >
              Dismiss
            </button>
          </div>
        </section>
      )}
      {count > 0 &&
        (phone ? (
          <div className="mbar" role="group" aria-label="Edit selected tasks">
            <p className="msum" role="status">
              <strong>{count} selected</strong>
              on this page
            </p>
            <button className="btn btn-secondary" type="button" onClick={onClear}>
              Clear
            </button>
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => setSheet(true)}
            >
              Edit
            </button>
          </div>
        ) : (
          <div
            className={busy ? "bulkbar busy-bar" : "bulkbar"}
            role="group"
            aria-label="Edit selected tasks"
          >
            <p className="bsel" role="status">
              <strong>{count} selected</strong> on this page{" "}
              <button
                className="blink"
                type="button"
                disabled={busy}
                onClick={onClear}
              >
                Clear selection
              </button>
            </p>
            {controls}
            <div className="bar-end">{applyButton}</div>
            {busy ? (
              <p className="hint-line" role="status">
                Applying the change to {taskCount(count)}
              </p>
            ) : (
              hintLine
            )}
          </div>
        ))}
      {phone && sheet && count > 0 && (
        <Sheet title={`Edit ${taskCount(count)}`} onClose={() => setSheet(false)}>
          {controls}
          {busy ? (
            <p className="hint-line" role="status">
              Applying the change to {taskCount(count)}
            </p>
          ) : (
            hintLine
          )}
          <div className="sheetfoot">{applyButton}</div>
        </Sheet>
      )}
      {confirming && status && (
        <Modal
          title={`Mark ${taskCount(count)} as ${status.name}?`}
          busy={false}
          onClose={() => setConfirming(false)}
        >
          {(close) => (
            <>
              <p>
                This moves every selected task to <strong>{status.name}</strong>{" "}
                and logs it in each task&apos;s activity.
              </p>
              <ul className="dlist">
                {listed.map((key) => (
                  <li key={key}>
                    <span className="tid">{key}</span>
                    {byKey.get(key)?.title}
                  </li>
                ))}
                {count > listed.length && (
                  <li className="more">and {count - listed.length} more</li>
                )}
              </ul>
              <p>
                Each task is checked on its own. These are skipped and listed
                afterwards:
              </p>
              <ul className="rules">
                <li>tasks waiting for a review decision</li>
                <li>tasks with no deliverable attached</li>
                <li>tasks someone else changed since this list loaded</li>
              </ul>
              <div className="dfoot">
                <button
                  className="btn btn-secondary"
                  type="button"
                  data-autofocus
                  onClick={close}
                >
                  Cancel
                </button>
                <button
                  className="btn btn-primary"
                  type="button"
                  onClick={() => {
                    close();
                    apply$(true);
                  }}
                >
                  Mark {taskCount(count)} {status.name}
                </button>
              </div>
            </>
          )}
        </Modal>
      )}
    </>
  );
}

/** The request itself failed: nobody knows which tasks changed. */
function unknownOutcome(count: number): Report {
  return {
    tone: "bad",
    heading: "We could not confirm the result.",
    text: `The connection dropped while applying the change to ${taskCount(count)}, so some may have changed and some may not. Reload the list to see the current state before trying again.`,
    updated: [],
    skipped: [],
    updatedText: "",
    reload: true,
  };
}
