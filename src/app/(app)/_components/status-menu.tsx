"use client";

// The one-tap status menu (S27 mockup): a button that opens a list of the
// workspace's statuses. Keyboard: Enter or Space opens, Up and Down move,
// Enter chooses, Escape closes and returns focus to the button.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { StatusChoice } from "@/server/work/task-status";

const CLASSES = {
  NOT_STARTED: "",
  ACTIVE: "active",
  WAITING: "waiting",
  PARKED: "parked",
  DONE: "done",
} as const;

export const NEEDS_DELIVERABLE = "Add a deliverable first.";
export const WAITING_FOR_REVIEWER = "Waiting for a reviewer.";

export function StatusMenu({
  taskKey,
  current,
  choices,
  hasDeliverable,
  waitingForReviewer,
  saving,
  large,
  onChoose,
}: {
  taskKey: string;
  current: { id: string; name: string; category: StatusChoice["category"] };
  choices: StatusChoice[];
  hasDeliverable: boolean;
  /** From the server: under review and this person cannot decide it. */
  waitingForReviewer: boolean;
  saving: boolean;
  large?: boolean;
  onChoose: (statusId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const menu = useId();

  const items = () =>
    Array.from(
      list.current?.querySelectorAll<HTMLButtonElement>("button") ?? [],
    );

  // Focus goes into the list when it opens, onto the current status.
  useEffect(() => {
    if (!open) return;
    const all = items();
    const checked = all.find(
      (item) => item.getAttribute("aria-checked") === "true",
    );
    (checked ?? all[0])?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  function close() {
    setOpen(false);
    button.current?.focus();
  }

  function keys(event: KeyboardEvent) {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const go = (to: number) => {
      event.preventDefault();
      all[(to + all.length) % all.length]?.focus();
    };
    if (event.key === "ArrowDown") go(at + 1);
    else if (event.key === "ArrowUp") go(at - 1);
    else if (event.key === "Home") go(0);
    else if (event.key === "End") go(all.length - 1);
    else if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab") setOpen(false);
  }

  // The current status is not a change, so nothing stands in its way (S114).
  const reasonFor = (choice: StatusChoice) =>
    choice.id === current.id
      ? null
      : choice.needsDeliverable && !hasDeliverable
        ? NEEDS_DELIVERABLE
        : waitingForReviewer && choice.category === "DONE"
          ? WAITING_FOR_REVIEWER
          : null;

  function choose(choice: StatusChoice) {
    if (reasonFor(choice)) return;
    close();
    if (choice.id !== current.id) onChoose(choice.id);
  }

  return (
    <span className="smenu-wrap" ref={root}>
      <button
        ref={button}
        type="button"
        className={`sbtn ${CLASSES[current.category]}${large ? " lg" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menu : undefined}
        aria-label={`${taskKey}. Status: ${current.name}. Change status`}
        disabled={saving}
        onClick={() => setOpen((was) => !was)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {saving ? (
          <>
            <span className="spinner" aria-hidden="true" />
            Saving…
          </>
        ) : (
          <>
            {current.name}
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </>
        )}
      </button>
      {open && (
        <ul
          className="smenu"
          id={menu}
          role="menu"
          aria-label="Set status"
          ref={list}
          onKeyDown={keys}
        >
          {choices.map((choice) => {
            const checked = choice.id === current.id;
            const blocked = reasonFor(choice);
            return (
              <li role="none" key={choice.id}>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={checked}
                  aria-disabled={blocked ? true : undefined}
                  tabIndex={-1}
                  onClick={() => choose(choice)}
                >
                  {checked ? (
                    <svg
                      className="tick"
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
                  ) : (
                    <span className="tick" aria-hidden="true" />
                  )}
                  {choice.name}
                  {checked && <span className="cur">Current</span>}
                  {blocked && <span className="why">{blocked}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </span>
  );
}
