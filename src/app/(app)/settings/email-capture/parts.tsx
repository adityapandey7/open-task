// Pieces shared by the Email capture page and the pages that stand in for it
// (E10 S80 mockup states). No hooks, so server and client components can use them.
import Link from "next/link";
import type { ReactNode } from "react";

const PATHS: Record<string, ReactNode> = {
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h9" />
    </>
  ),
  check: <path d="M5 12l4 4 10-10" />,
  done: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12l3 3 5-6" />
    </>
  ),
  warn: <path d="M12 3l10 18H2zM12 10v5m0 3v.01" />,
  alert: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v6m0 3v.01" />
    </>
  ),
};

export function Ico({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg
      className="ec-ic"
      viewBox="0 0 24 24"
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

export const INTRO =
  "Forward mail to an address below and it becomes a task. Only mail from the senders you allow is read.";

/** Breadcrumb, title and (when given) the sentence under it. */
export function Head({ intro = false }: { intro?: boolean }) {
  return (
    <>
      <p className="ec-crumbs">
        <Link href="/settings">Settings</Link> &rsaquo; Email capture
      </p>
      <div className="phead">
        <div>
          <h1>Email capture</h1>
          {intro && <p>{INTRO}</p>}
        </div>
      </div>
    </>
  );
}

/** Manager and Member (the mockup's first denied frame); a Client never gets here. */
export function CaptureDenied() {
  return (
    <div className="ec">
      <Head />
      <section className="ec-denied" role="region" aria-labelledby="ec-denied-h">
        <Ico name="lock" />
        <h2 id="ec-denied-h">You do not have access to this page</h2>
        <p>
          Only an Admin can manage forwarding addresses and allowed senders.
          Ask an Admin if you need a change.
        </p>
        <Link className="btn btn-secondary" href="/home">
          Back to My Work
        </Link>
      </section>
    </div>
  );
}

/** Titles at once, placeholders where the rows will be, nothing to click. */
export function CaptureLoading() {
  // The card titles are real headings; only the placeholder lines are hidden.
  const rows = (n: number) => (
    <div aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <div className="ec-skrow" key={i}>
          <span className="ec-sk" />
          <span className="ec-sk" />
          <span className="ec-sk" />
        </div>
      ))}
    </div>
  );
  return (
    <div className="ec" aria-busy="true">
      <Head intro />
      <div className="ec-card">
        <h2>Forwarding addresses</h2>
        {rows(3)}
      </div>
      <div className="ec-card">
        <h2>Allowed senders</h2>
        {rows(2)}
      </div>
      <div className="ec-card">
        <h2>Messages not turned into work</h2>
        {rows(2)}
      </div>
      <p className="sr" role="status">
        Loading email capture settings
      </p>
    </div>
  );
}
