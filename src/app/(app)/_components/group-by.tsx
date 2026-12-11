"use client";

// The Group by control (S51 mockup), the same on /tasks and /dashboard: one
// choice, applied on selection (a popover on desktop, a bottom sheet on phones).
// The address is the state: a choice navigates to the new query string, back to
// page 1, and None removes `group=`.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { keepView } from "@/lib/saved-views";
import {
  GROUP_CHOICES,
  groupLabel,
} from "@/lib/task-groups";
import {
  serialiseTaskQuery,
  taskQueryHref,
  type GroupBy as Group,
  type TaskQuery,
} from "@/lib/task-query";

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

export function GroupBy({
  path,
  query,
  choices: offered = GROUP_CHOICES,
  noneLabel = "None",
  noneNote = "One flat list",
}: {
  /** The page the grouping belongs to: "/tasks", "/dashboard" or "/home". */
  path: string;
  query: TaskQuery;
  /** My Work offers fewer groupings than the task lists (S52). */
  choices?: readonly (Group | null)[];
  /** What "no grouping" is called: "None", or "Day" on My Work. */
  noneLabel?: string;
  noneNote?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const key = serialiseTaskQuery(query);
  // What is chosen now: ahead of the address until the new page arrives.
  const [seen, setSeen] = useState(key);
  const [chosen, setChosen] = useState<Group | null>(query.group);
  if (seen !== key) {
    setSeen(key);
    setChosen(query.group);
  }

  const choose = (group: Group | null) => {
    setOpen(false);
    setSheet(false);
    if (group === chosen) return;
    setChosen(group);
    start(() =>
      router.push(
        taskQueryHref(path, keepView({ ...query, group, page: 1 })),
      ),
    );
  };

  useEffect(() => {
    if (pending) document.body.dataset.filtering = "1";
    else delete document.body.dataset.filtering;
    return () => {
      delete document.body.dataset.filtering;
    };
  }, [pending]);

  // ---- Desktop popover ----
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  // ---- Phone sheet ----
  const [sheet, setSheet] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (sheet && !element.open) element.showModal();
    if (!sheet && element.open) element.close();
  }, [sheet]);

  const text = chosen ? groupLabel(chosen) : noneLabel;
  const face = (
    <>
      {pending ? <span className="tg-spin" aria-hidden="true" /> : null}
      <span className="gl">Group by:</span> <strong>{text}</strong>
      <Chevron />
    </>
  );
  const choices = (name: string) =>
    offered.map((group) => (
      <label className="tg-opt" key={group ?? "none"}>
        <input
          type="radio"
          name={name}
          checked={chosen === group}
          onChange={() => choose(group)}
        />
        <span>
          {group ? groupLabel(group) : noneLabel}
          {group === null && <small>{noneNote}</small>}
        </span>
      </label>
    ));

  return (
    <div className="tg-row" data-testid="group-by">
      <div className="tg-wrap" ref={wrap}>
        <button
          ref={button}
          type="button"
          className={chosen ? "tf-btn tg-btn has" : "tf-btn tg-btn"}
          aria-haspopup="true"
          aria-expanded={open}
          aria-busy={pending}
          disabled={pending}
          data-field="group"
          onClick={() => setOpen(!open)}
        >
          {face}
        </button>
        {open && (
          <div className="tf-pop tg-pop">
            <fieldset>
              <legend className="sr">Group by</legend>
              {choices("group-desk")}
            </fieldset>
          </div>
        )}
      </div>

      <div className="tg-mob">
        <button
          type="button"
          className={chosen ? "tf-btn tg-btn has" : "tf-btn tg-btn"}
          aria-busy={pending}
          disabled={pending}
          onClick={() => setSheet(true)}
        >
          {face}
        </button>
      </div>
      <dialog
        ref={dialog}
        className="tf-sheet"
        aria-label="Group by"
        onClose={() => setSheet(false)}
      >
        {sheet && (
          <>
            <div className="tf-sheethead">
              <h2>Group by</h2>
              <button
                type="button"
                className="btn btn-secondary"
                aria-label="Close group by"
                onClick={() => setSheet(false)}
              >
                <Cross />
              </button>
            </div>
            <div className="tf-sheetbody">
              <fieldset className="tg-sheetset">
                <legend className="sr">Group by</legend>
                {choices("group-sheet")}
              </fieldset>
            </div>
          </>
        )}
      </dialog>
      {pending && (
        <p className="tg-status" role="status">
          Updating the list
        </p>
      )}
    </div>
  );
}
