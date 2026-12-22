import Link from "next/link";

/** The heading and breadcrumb at once, and placeholders where the card will be. */
export function ExportLoading() {
  return (
    <div className="xp" aria-busy="true">
      <p className="xp-crumb">
        <Link href="/settings">&larr; Settings</Link>
      </p>
      <h1>Export workspace data</h1>
      <div className="xp-card" aria-hidden="true">
        <span className="wm-skel" style={{ width: "40%" }} />
        <span className="wm-skel" style={{ width: "80%" }} />
        <span className="wm-skel wm-skel-block" />
      </div>
      <p className="xp-muted" role="status">
        Loading export...
      </p>
    </div>
  );
}
