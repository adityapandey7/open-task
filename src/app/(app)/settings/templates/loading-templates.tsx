import Link from "next/link";

/**
 * The heading at once, placeholders where the cards will be, and only Skip live
 * (E09 S71 mockup 11): nothing can be chosen before the list is known.
 */
export function TemplatesLoading() {
  return (
    <div className="tp" aria-busy="true">
      <div className="phead">
        <div>
          <h1>Start from a template</h1>
          <p>
            Pick a ready-made setup for your first client, or skip and build
            your own. You can come back from Settings, Templates.
          </p>
        </div>
      </div>
      <div className="tp-picks" aria-hidden="true">
        {[0, 1].map((n) => (
          <div className="tp-pick" key={n}>
            <span className="tp-skel" style={{ width: "60%" }} />
            <span className="tp-skel" />
            <span className="tp-skel" style={{ width: "40%" }} />
          </div>
        ))}
      </div>
      <p className="tp-hint" role="status">
        Loading templates...
      </p>
      <div className="tp-foot">
        <Link className="btn btn-secondary" href="/home">
          Skip for now
        </Link>
      </div>
    </div>
  );
}
