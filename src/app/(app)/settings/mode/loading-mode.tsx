import Link from "next/link";

/**
 * The heading and breadcrumb at once, and placeholders where the switch will be:
 * a placeholder is not a control, so nothing can be tapped before the true
 * state is known (E08 S67 mockup 14).
 */
export function ModeLoading() {
  return (
    <div className="wm" aria-busy="true">
      <p className="crumb">
        <Link href="/settings">Settings</Link> / Workspace mode
      </p>
      <div className="phead">
        <div>
          <h1>Workspace mode</h1>
        </div>
      </div>
      <div className="wm-card" aria-hidden="true">
        <div className="wm-row">
          <div>
            <span className="wm-skel" style={{ width: "40%" }} />
            <span className="wm-skel" style={{ width: "80%" }} />
          </div>
          <span className="wm-skel wm-skel-switch" />
        </div>
        <span className="wm-skel wm-skel-block" />
      </div>
      <p className="wm-muted" role="status">
        Loading workspace mode...
      </p>
    </div>
  );
}
