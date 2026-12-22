"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * A modal dialog, open for as long as it is rendered. Focus goes to the element
 * marked data-autofocus, and returns to the opener on close. When a step ends
 * and the dialog stays, focus is back on the control that had it (S104).
 */
export function Modal({
  title,
  busy,
  onClose,
  children,
}: {
  title: string;
  /** Holds the dialog open while a change is being made. */
  busy: boolean;
  onClose: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const heading = useId();
  const last = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!dialog || dialog.open) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [dialog]);

  // A control disabled while waiting loses the focus. Something in the dialog
  // that has taken it meanwhile, such as a field with an error, keeps it.
  useEffect(() => {
    if (busy || !dialog?.open) return;
    const now = document.activeElement;
    if (now && now !== dialog && dialog.contains(now)) return;
    if (last.current?.isConnected) last.current.focus();
  }, [busy, dialog]);

  // close() rather than unmounting, so that focus returns to the opener.
  const close = () => dialog?.close();

  return (
    <dialog
      className="dialog"
      ref={setDialog}
      aria-labelledby={heading}
      onFocus={(event) => {
        if (event.target !== dialog) last.current = event.target;
      }}
      onClose={onClose}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
    >
      <h2 id={heading}>{title}</h2>
      {children(close)}
    </dialog>
  );
}
