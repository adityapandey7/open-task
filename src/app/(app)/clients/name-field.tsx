"use client";

import { useEffect, useRef } from "react";
import { NAME_MAX_LENGTH } from "@/lib/client-work";

export function NameField({
  id,
  label,
  value,
  busy,
  error,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  busy: boolean;
  /** A new object for each attempt, so that focus returns each time. */
  error: { message: string } | null;
  onChange: (value: string) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (error) field.current?.focus();
  }, [error]);

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        ref={field}
        id={id}
        type="text"
        autoComplete="off"
        maxLength={NAME_MAX_LENGTH}
        data-autofocus
        value={value}
        readOnly={busy}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && (
        <p className="error-text" id={`${id}-error`} role="alert">
          {error.message}
        </p>
      )}
    </div>
  );
}
