"use client";

import { useEffect, useId, useState, type ReactNode } from "react";

/**
 * A modal dialog, open for as long as it is rendered. Focus goes to the element
 * marked data-autofocus, and returns to the opener on close.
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

  useEffect(() => {
    if (!dialog || dialog.open) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [dialog]);

  // close() rather than unmounting, so that focus returns to the opener.
  const close = () => dialog?.close();

  return (
    <dialog
      className="dialog"
      ref={setDialog}
      aria-labelledby={heading}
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
