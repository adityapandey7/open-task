import Link from "next/link";

/** The heading and breadcrumb at once, and placeholders where the card will be. */
export function DataRequestsLoading({
  title = "Personal data requests",
  back = "Settings",
  href = "/settings",
}: {
  title?: string;
  back?: string;
  href?: string;
}) {
  return (
    <div className="xp dr" aria-busy="true">
      <p className="xp-crumb">
        <Link href={href}>&larr; {back}</Link>
      </p>
      <h1>{title}</h1>
      <div className="xp-card" aria-hidden="true">
        <span className="wm-skel" style={{ width: "40%" }} />
        <span className="wm-skel" style={{ width: "80%" }} />
        <span className="wm-skel wm-skel-block" />
      </div>
      <p className="xp-muted" role="status">
        Loading...
      </p>
    </div>
  );
}
