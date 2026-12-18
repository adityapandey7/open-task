// Small pieces shared by the custom field pages (E08 S68 mockup). No hooks, so
// server and client components can both use them.
import Link from "next/link";
import type { ReactNode } from "react";
import { TYPE_LABELS, type FieldType } from "@/lib/custom-fields";

export const FIELDS_HREF = "/settings/custom-fields";

const PATHS: Record<string, ReactNode> = {
  lock: (
    <>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  warn: (
    <>
      <path d="M12 3 2 20h20z" />
      <path d="M12 10v5M12 18h.01" />
    </>
  ),
  check: <path d="m5 12 5 5 9-10" />,
  up: <path d="m6 15 6-6 6 6" />,
  down: <path d="m6 9 6 6 6-6" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  text: <path d="M5 7V5h14v2M12 5v14M9 19h6" />,
  number: <path d="M9 4 7 20M17 4l-2 16M4 9h17M3 15h17" />,
  date: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  dropdown: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m9 11 3 3 3-3" />
    </>
  ),
  archive: (
    <>
      <rect x="3" y="4" width="18" height="4" rx="1" />
      <path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4" />
    </>
  ),
  restore: (
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </>
  ),
};

export function Ico({ name }: { name: keyof typeof PATHS | string }) {
  return (
    <svg className="cf-ic" viewBox="0 0 24 24" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

const TYPE_ICON: Record<FieldType, string> = {
  TEXT: "text",
  NUMBER: "number",
  DATE: "date",
  DROPDOWN: "dropdown",
};

/** Icon and word, so the type is never told by colour alone. */
export function TypeChip({ type }: { type: FieldType }) {
  return (
    <span className={`cf-chip cf-t-${type.toLowerCase()}`}>
      <Ico name={TYPE_ICON[type]} />
      {TYPE_LABELS[type]}
    </span>
  );
}

export const typeIcon = (type: FieldType) => TYPE_ICON[type];

/** Settings / Custom fields / ... */
export function Crumbs({ here }: { here?: string }) {
  return (
    <p className="crumb">
      <Link href="/settings">Settings</Link> /{" "}
      {here ? <Link href={FIELDS_HREF}>Custom fields</Link> : "Custom fields"}
      {here ? ` / ${here}` : null}
    </p>
  );
}

/** The date an archive happened, as people write it here: 3 Dec 2026. */
export const archivedDate = (date: Date) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(date);
