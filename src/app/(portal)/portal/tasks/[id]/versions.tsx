// The Deliverable panel as a client reads it (S34 mockup states 38 to 47): the
// versions the team shared, newest first, with the decision made on each. No
// staff email, no Internal marker, nothing to add or remove.
import Link from "next/link";
import { sizeLabel } from "@/lib/deliverable";
import { versionTitle } from "@/lib/deliverable-versions";
import type { PortalDecision, PortalVersion } from "@/server/portal/serialise";
import { RetryButton } from "../../../_components/retry-button";

function Decision({ decision }: { decision: PortalDecision }) {
  if (decision.status === "pending") {
    return (
      <div className="decision pending">
        <p>
          <strong className="tag">Awaiting your approval.</strong>Sent{" "}
          {decision.sentAt}
        </p>
        <Link className="btn btn-primary btn-small" href="/portal/approvals">
          Review and decide
        </Link>
      </div>
    );
  }
  if (decision.status === "superseded") {
    return (
      <div className="decision superseded">
        <p>
          <strong className="tag">
            {decision.byVersion === null
              ? "Request withdrawn"
              : `Superseded by version ${decision.byVersion}`}
          </strong>
        </p>
        {decision.byVersion !== null && <p>Replaced before anyone decided.</p>}
      </div>
    );
  }
  const approved = decision.status === "approved";
  return (
    <div className={approved ? "decision approved" : "decision changes"}>
      <p>
        <strong className="tag">
          {approved ? "Approved" : "Changes requested"} by {decision.by}
          {decision.you && " (you)"}, {decision.at}
        </strong>
      </p>
      {decision.note && <blockquote>{decision.note}</blockquote>}
    </div>
  );
}

function Version({ version }: { version: PortalVersion }) {
  const heading = `version-${version.id}`;
  const shared = `Shared by ${version.sharedBy} on ${version.sharedAt}.`;
  return (
    <li
      className={version.current ? "ver is-current" : "ver"}
      aria-labelledby={heading}
    >
      <div className="vhead">
        <h3 id={heading}>{versionTitle(version.version, version.current)}</h3>
        <span className="badge you">Shared with you</span>
      </div>
      {version.kind === "link" ? (
        <>
          <strong className="vfile">
            <a href={version.url} target="_blank" rel="noopener noreferrer">
              {version.url}
            </a>
          </strong>
          <p className="vmeta">
            Link on {version.host}. Opens in a new tab. {shared}
          </p>
        </>
      ) : (
        <>
          <strong className="vfile">{version.name}</strong>
          <p className="vmeta">
            {version.type}, {sizeLabel(version.size)}. {shared}
          </p>
        </>
      )}
      {version.decision && <Decision decision={version.decision} />}
      {version.kind === "link" && (
        <div className="vacts">
          <a
            className="btn btn-secondary btn-small"
            href={version.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open
            <span className="sr"> (opens in a new tab, on another website)</span>
          </a>
        </div>
      )}
    </li>
  );
}

/** `versions` is "failed" when they could not be loaded; the page still shows. */
export function Versions({
  versions,
}: {
  versions: PortalVersion[] | "failed";
}) {
  if (versions === "failed") {
    return (
      <section className="panel col1" aria-label="Deliverable">
        <h2>Deliverable</h2>
        <div className="alert alert-danger" role="alert">
          <strong>We could not load the versions.</strong> Please try again.
        </div>
        <div className="actions">
          <RetryButton />
        </div>
      </section>
    );
  }
  if (versions.length === 0) {
    return (
      <section className="panel col1" aria-label="Deliverable">
        <h2>Deliverable</h2>
        <p className="muted">Nothing has been shared on this task yet.</p>
      </section>
    );
  }
  return (
    <section className="panel col1" aria-label="Deliverable">
      <h2>
        Deliverable{" "}
        <span className="count">
          {versions.length} {versions.length === 1 ? "version" : "versions"}
        </span>
      </h2>
      <ol className="vers" aria-label="Versions, newest first">
        {versions.map((version) => (
          <Version key={version.id} version={version} />
        ))}
      </ol>
    </section>
  );
}
