// The deliverable of one request as the portal shows it (S36 previews): an
// inline preview, a download card or a link card. Shared by the inbox and the
// task page's decision panel. Not a client module itself.
import { sizeLabel } from "@/lib/deliverable";
import type { PortalApproval } from "@/server/portal/serialise";
import { Preview } from "./preview";

export const fileHref = (item: PortalApproval) =>
  `/portal/tasks/${item.key}/files/${item.versionId}`;

export function Source({
  item,
  workspaceName,
}: {
  item: PortalApproval;
  workspaceName: string;
}) {
  const { source } = item;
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
          <span className="sub">Link shared by {workspaceName}</span>
          <p className="url">{source.url}</p>
          <p className="outside">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
            </svg>
            <span>
              Opens a page outside this portal. We do not check what is on it.
            </span>
          </p>
          <a
            className="btn btn-secondary"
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
  const type =
    source.type === "PowerPoint" ? "PowerPoint presentation" : source.type;
  const summary = `${type}, ${sizeLabel(source.size)}`;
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
          <path d="M14 3v5h5M9 13h6M9 17h6" />
        </svg>
        <div>
          <strong>{source.name}</strong>
          <span className="sub">{summary}</span>
          <span className="sub">
            This type of file cannot be previewed here. Download it to open it
            on your device.
          </span>
          <a className="btn btn-secondary" href={fileHref(item)}>
            Download
          </a>
        </div>
      </div>
    );
  }
  return (
    <Preview
      // A new request starts its own preview.
      key={item.id}
      kind={source.preview}
      name={source.name}
      summary={summary}
      src={`${fileHref(item)}?inline=1`}
      download={fileHref(item)}
      typeLabel={source.type}
    />
  );
}

