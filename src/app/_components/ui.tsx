// Pieces of the approved visual language (S08 mockup).
import type { ReactNode } from "react";

export function Brand() {
  return (
    <p className="brand">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        aria-hidden="true"
      >
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <path d="m8 12.5 3 3 5.5-6.5" />
      </svg>
      <span>Open Task</span>
    </p>
  );
}

/** A centred card under the product name. */
export function AuthScreen({ children }: { children?: ReactNode }) {
  return (
    <main className="auth">
      <Brand />
      {children}
    </main>
  );
}

const ICONS = {
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  enter: <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  link: (
    <path d="M10 14a4 4 0 0 0 6 .5l3-3a4 4 0 0 0-5.6-5.7l-1.5 1.5M14 10a4 4 0 0 0-6-.5l-3 3a4 4 0 0 0 5.6 5.7l1.5-1.5" />
  ),
};

export function Icon({
  name,
  warn = false,
}: {
  name: keyof typeof ICONS;
  warn?: boolean;
}) {
  return (
    <div className={warn ? "icon warn" : "icon"} aria-hidden="true">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {ICONS[name]}
      </svg>
    </div>
  );
}

export function Busy({ children }: { children: ReactNode }) {
  return (
    <>
      <span className="spinner" aria-hidden="true" />
      {children}
    </>
  );
}
