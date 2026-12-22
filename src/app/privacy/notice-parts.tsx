// Pieces of the privacy notice pages (S92 mockup), shared by the public notice
// and the accept page. Nothing here needs the browser.
import {
  effectiveLabel,
  noticeSections,
  PLACEHOLDER_DETAIL,
  PLACEHOLDER_TITLE,
  type NoticeAudience,
} from "@/lib/privacy-notice";

const WARN_ICON = (
  <svg
    className="pnic"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01" />
  </svg>
);

/** The labelled placeholder warning: the text is not legal text yet. */
export function PlaceholderNote({ short }: { short?: boolean }) {
  return (
    <div className="alert alert-warning pnwarn" role="note">
      {WARN_ICON}
      <p>
        <strong>{PLACEHOLDER_TITLE}</strong>
        {short ? null : ` ${PLACEHOLDER_DETAIL}`}
      </p>
    </div>
  );
}

export function VersionRow({
  version,
  detail,
}: {
  version: number;
  detail?: string;
}) {
  return (
    <p className="pnver">
      <span className="pnbadge">Version {version}</span>
      <span>{detail ?? `Effective ${effectiveLabel()}`}</span>
    </p>
  );
}

/** The notice text, as a scrollable region a keyboard can reach. */
export function NoticeBody({
  audience,
  label,
}: {
  audience: NoticeAudience;
  label: string;
}) {
  return (
    <div className="pnbody" tabIndex={0} role="region" aria-label={label}>
      {noticeSections(audience).map((section) => (
        <div key={section.heading}>
          <h2>{section.heading}</h2>
          <p>{section.body}</p>
        </div>
      ))}
    </div>
  );
}
