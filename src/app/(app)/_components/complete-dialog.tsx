"use client";

// The warning before a parent is completed with open subtasks (E08 S64
// mockup): focus starts on Cancel, Escape cancels, the dialog traps focus and
// hands it back to the status control. The server asks again every time.
import { DIALOG_LIST, openWords } from "@/lib/subtasks";
import type { OpenSubtask } from "@/server/work/task-status";
import { Modal } from "../people/modal";

export function CompleteDialog({
  taskKey,
  title,
  open,
  statusName,
  busy,
  failed,
  onConfirm,
  onClose,
}: {
  taskKey: string;
  /** The parent's title, when the caller has it. */
  title?: string;
  open: OpenSubtask[];
  /** The status it still has, for the failure line. */
  statusName: string;
  busy: boolean;
  failed: boolean;
  onConfirm: () => void;
  /** However the dialog was closed (Cancel, Escape, or after confirming). */
  onClose: () => void;
}) {
  const shown = open.slice(0, DIALOG_LIST);
  return (
    <Modal
      title={`Complete ${taskKey} with ${openWords(open.length)}?`}
      busy={busy}
      onClose={onClose}
    >
      {(close) => (
        <>
          <p>
            <strong>
              {taskKey}
              {title ? ` ${title}` : ""}
            </strong>{" "}
            has subtasks that are not done. They stay open, keep their owners and due dates, and are
            not closed for you.
          </p>
          <ul className="opensubs" aria-label="Open subtasks">
            {shown.map((one) => (
              <li key={one.key}>
                <span>
                  <span className="tid">{one.key}</span>
                  <strong>{one.title}</strong>
                </span>
                <span className="meta">
                  {one.owner} &middot; {one.status}
                  {one.due && (
                    <>
                      {" "}
                      &middot;{" "}
                      {one.overdue ? (
                        <>
                          <span className="urgent">overdue</span> {one.due}
                        </>
                      ) : (
                        <>due {one.due}</>
                      )}
                    </>
                  )}
                </span>
              </li>
            ))}
            {open.length > shown.length && (
              <li>
                <span className="meta">
                  and {open.length - shown.length} more
                </span>
              </li>
            )}
          </ul>
          {failed && (
            <div className="alert alert-danger" role="alert">
              <svg className="aico" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 3 2 20h20L12 3ZM12 10v4M12 17.5v.5" />
              </svg>
              Couldn&apos;t save. {taskKey} is still {statusName}.
            </div>
          )}
          <div className="dfoot sidebyside">
            <button
              type="button"
              className="btn btn-secondary"
              data-autofocus
              aria-disabled={busy ? true : undefined}
              onClick={() => {
                if (!busy) close();
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={onConfirm}
            >
              {busy && <span className="spinner" aria-hidden="true" />}
              {busy ? "Completing…" : failed ? "Try again" : "Complete anyway"}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
