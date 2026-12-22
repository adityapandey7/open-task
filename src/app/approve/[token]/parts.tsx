// Pieces of the no-login approval page (S44 mockup), shared by the server page
// and the client component. No portal shell: no navigation, no account menu.
// Nothing here needs the browser, so none of it is a client module.
import type { ReactNode } from "react";
import { sizeLabel } from "@/lib/deliverable";
import { PRIVACY_NOTICE_PATH } from "@/lib/privacy-notice";
import type { LinkedApproval } from "@/server/portal/serialise";
import { Preview } from "@/app/(portal)/portal/approvals/preview";

/** The header of a link that works: the agency, and what this page is. */
export function LinkBar({ agency }: { agency: string }) {
  return (
    <header className="lbar">
      <span className="lname">{agency}</span>
      <span className="ltag">Approval request</span>
    </header>
  );
}

/** The header of every page that must not say whose request it is. */
export function NeutralBar() {
  return (
    <header className="lbar neutral">
      <span className="lname">Approval request</span>
    </header>
  );
}

/**
 * The foot of every approval page (S92 mockup state 7): who sent it, and the
 * privacy notice, which opens in a new tab. Nothing is recorded here and nobody
 * is blocked: this page needs no sign-in.
 */
export function LinkFooter({ agency }: { agency?: string }) {
  return (
    <footer className="sitefoot">
      {agency ? `${agency} via Open Task` : "Open Task"} &middot;{" "}
      <a href={PRIVACY_NOTICE_PATH} target="_blank" rel="noopener">
        Privacy notice<span className="sr"> (opens in a new tab)</span>
      </a>
    </footer>
  );
}

const PERSON_ICON = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
  </svg>
);

/** Whose decision this is. The link is personal; it says so first. */
export function Who({
  approval,
  verb,
  warn,
}: {
  approval: LinkedApproval;
  verb: "deciding" | "viewing";
  /** "Not you?" line, for the page that can still decide. */
  warn?: boolean;
}) {
  const { viewer } = approval;
  return (
    <div className="lwho">
      {PERSON_ICON}
      <div>
        <p>
          You are {verb} as <strong>{viewer.name}</strong> ({viewer.company})
        </p>
        {warn && (
          <p className="sub">
            Not you? Do not use this page. Tell {approval.sentBy} at{" "}
            {approval.workspaceName}.
          </p>
        )}
      </div>
    </div>
  );
}

const PILLS = {
  waiting: { text: "Awaiting your approval", tone: "waiting" },
  approved: { text: "Approved", tone: "done" },
  changes: { text: "Changes requested", tone: "waiting" },
} as const;

export function TaskHead({
  approval,
  state,
}: {
  approval: LinkedApproval;
  state: LinkedApproval["state"];
}) {
  const pill = PILLS[state];
  return (
    <div className="thead">
      <span className="tid">{approval.key}</span>
      <h1>{approval.title}</h1>
      <p>
        <span className={`pill ${pill.tone}`}>{pill.text}</span>
      </p>
    </div>
  );
}

/** "Approved by Anita Rao (Acme Retail) by link, 9 Dec 2026, 15:35 IST" */
export function decisionTag(
  approval: LinkedApproval,
  result: "approved" | "changes",
): string {
  const { decision } = approval;
  if (!decision) return "";
  return `${result === "approved" ? "Approved" : "Changes requested"} by ${decision.by}${
    decision.company ? ` (${decision.company})` : ""
  }${decision.byLink ? " by link" : ""}, ${decision.at}`;
}

const sourceName = (approval: LinkedApproval) =>
  approval.source.kind === "link" ? approval.source.host : approval.source.name;

/** A request that is closed: what was decided, by whom and when, never the note. */
export function ClosedPanel({
  approval,
  notSaved,
}: {
  approval: LinkedApproval;
  /** The person tried to decide and was too late. */
  notSaved?: boolean;
}) {
  const { decision } = approval;
  const result = approval.state === "changes" ? "changes" : "approved";
  return (
    <section className="panel decide closed" aria-label="Already decided">
      <h2>Already decided</h2>
      <p>
        {decision?.you
          ? "This request has already been decided. Nothing more can be done from this link."
          : notSaved
            ? `Someone at ${approval.viewer.company} already decided this request. Your decision was not saved and nothing was changed.`
            : `Someone at ${approval.viewer.company} already decided this request. Nothing more can be done from this link.`}
      </p>
      {decision && (
        <div
          className={result === "approved" ? "decision approved" : "decision changes"}
        >
          <p>
            <strong className="tag">{decisionTag(approval, result)}</strong>
          </p>
        </div>
      )}
      <dl className="facts">
        <div>
          <dt>Version decided</dt>
          <dd>{`Version ${approval.version} (${sourceName(approval)})`}</dd>
        </div>
      </dl>
    </section>
  );
}

/** The read-only page of a request that was decided (mockup states 16 and 17). */
export function DecidedPage({
  approval,
  notSaved,
}: {
  approval: LinkedApproval;
  notSaved?: boolean;
}): ReactNode {
  return (
    <main className="pmain lmain">
      <Who approval={approval} verb="viewing" />
      <TaskHead approval={approval} state={approval.state} />
      <ClosedPanel approval={approval} notSaved={notSaved} />
    </main>
  );
}

/**
 * The version asked about: an inline preview, a download card or a link card
 * (S36 rules). A link is only ever shown, never fetched by the server. The
 * file comes from this page's own token-checked route.
 */
export function Source({
  approval,
  token,
}: {
  approval: LinkedApproval;
  token: string;
}) {
  const { source } = approval;
  const file = `/approve/${token}/file`;
  if (source.kind === "link") {
    return (
      <div className="linkcard">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" />
        </svg>
        <div>
          <strong>{source.host}</strong>
          <span className="sub">Link shared by {approval.workspaceName}</span>
          <p className="url">{source.url}</p>
          <p className="outside">
            Opens a page outside this page. We do not check what is on it.
          </p>
          <a
            className="btn btn-secondary btn-small"
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open link<span className="sr"> (opens in a new tab)</span>
          </a>
        </div>
      </div>
    );
  }
  const summary = `Version ${approval.version}, ${source.type}, ${sizeLabel(source.size)}`;
  if (source.preview === "download") {
    return (
      <div className="dlcard">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
          <path d="M14 3v5h5M12 11v6M9.5 14.5L12 17l2.5-2.5" />
        </svg>
        <div>
          <strong>{source.name}</strong>
          <span className="sub">{summary}</span>
          <span className="sub">This file cannot be previewed here.</span>
          <a className="btn btn-secondary btn-small" href={file}>
            Download file
          </a>
        </div>
      </div>
    );
  }
  return (
    <Preview
      kind={source.preview}
      name={source.name}
      summary={summary}
      src={`${file}?inline=1`}
      download={file}
      typeLabel={source.type}
      downloadStyle="btn-secondary"
    />
  );
}
