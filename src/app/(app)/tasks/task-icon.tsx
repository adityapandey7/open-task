// The line icons of the E10 mockups (S82 to S89), drawn in one place: History
// entries, the notices on the task page and the alerts in its dialogs. They are
// hidden from assistive technology; the words beside them always say the same.
import type { ReactNode } from "react";

const PATHS = {
  flag: <path d="M5 21V4m0 1h12l-2 4 2 4H5" />,
  date: (
    <>
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M4 10h16M9 3v4M15 3v4" />
    </>
  ),
  comment: <path d="M4 5h16v11H9l-5 4z" />,
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 7l9 6 9-6" />
    </>
  ),
  warn: <path d="M12 3l10 18H2zM12 10v5m0 3v.01" />,
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v6m0 3v.01" />
    </>
  ),
  ok: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12l3 3 5-6" />
    </>
  ),
  no: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9 9l6 6m0-6l-6 6" />
    </>
  ),
  photo: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.5" />
      <path d="M4 18l5-5 4 4 3-3 4 4" />
    </>
  ),
  doc: <path d="M5 4h10l4 4v12H5zM9 13h6M9 17h6" />,
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type TaskIconName = keyof typeof PATHS;

export function TaskIcon({ name, size = 18 }: { name: TaskIconName; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}
