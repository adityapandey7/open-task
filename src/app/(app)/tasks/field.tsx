"use client";

// The labelled fields of the task forms.
import type { ReactNode } from "react";
import type { TaskErrors } from "@/lib/task";

export type FieldName = keyof TaskErrors;

export const fieldId = (field: FieldName) => `task-${field}`;

export function Field({
  field,
  label,
  optional,
  error,
  children,
}: {
  field: FieldName;
  label: string;
  optional?: boolean;
  error?: string;
  children: (attributes: {
    id: string;
    "aria-invalid"?: true;
    "aria-describedby"?: string;
  }) => ReactNode;
}) {
  const id = fieldId(field);
  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {optional && <span className="opt"> (optional)</span>}
      </label>
      {children({
        id,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": error ? `${id}-error` : undefined,
      })}
      {error && (
        <p className="error-text" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Something shown where a field would be, because it cannot be chosen. */
export function Fixed({ label, value }: { label: string; value: string }) {
  return (
    <>
      <span className="flabel">{label}</span>
      <div className="static">{value}</div>
    </>
  );
}
