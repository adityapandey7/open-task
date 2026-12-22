// The approvals inbox as a client reads it (S36 mockup): a list of requests and
// the one selected beside it (a phone shows one at a time). Only whitelisted
// fields; nothing here decides, that is S37.
import Link from "next/link";
import type { ReactNode } from "react";
import { dueShort } from "@/lib/portal";
import type { InboxTab } from "@/lib/portal-approvals";
import type { PortalApproval } from "@/server/portal/serialise";
import { fileHref, Source } from "./source";

const BASE = "/portal/approvals";

/** The address of one request in a tab. */
export const itemHref = (tab: InboxTab, id: string): string =>
  tab === "decided"
    ? `${BASE}?tab=decided&id=${encodeURIComponent(id)}`
    : `${BASE}?id=${encodeURIComponent(id)}`;

const due = (item: PortalApproval) =>
  item.dueDate === null ? "No due date" : `Due ${dueShort(item.dueDate)}`;

const who = (name: string, you: boolean) => (you ? `${name} (you)` : name);

/** What a decided or replaced request reads as in the list and the detail. */
function outcome(item: PortalApproval): string | null {
  if (item.decision) {
    const verb = item.state === "approved" ? "Approved" : "Changes requested";
    return `${verb} by ${who(item.decision.by, item.decision.you)}`;
  }
  return null;
}

export function ApprovalList({
  items,
  tab,
  selected,
}: {
  items: PortalApproval[];
  tab: InboxTab;
  selected: string | null;
}) {
  return (
    <ul
      className="alist"
      aria-label={tab === "waiting" ? "Waiting for your approval" : "Decided requests"}
    >
      {items.map((item) => {
        const result = outcome(item);
        return (
          <li key={item.id}>
            <Link
              className="aitem"
              href={itemHref(tab, item.id)}
              aria-current={item.id === selected ? "true" : undefined}
            >
              <span className="tid">{item.key}</span>
              <strong>{item.title}</strong>
              <span className="m">
                {item.project ? `${item.project}, ` : ""}version {item.version}
              </span>
              {tab === "waiting" ? (
                <>
                  <span className="m">
                    Sent by {item.sentBy} on {item.sentOn}
                  </span>
                  <span className="m due">{due(item)}</span>
                </>
              ) : result ? (
                <>
                  <span
                    className={
                      item.state === "approved" ? "res ok" : "res ch"
                    }
                  >
                    {result}
                  </span>
                  <span className="m">{item.decision?.at}</span>
                </>
              ) : (
                <span className="m">
                  Replaced by version {item.replacedBy} before anyone decided.
                  {item.replacedOn && (
                    <>
                      {" "}
                      <span className="pdate">{item.replacedOn}</span>
                    </>
                  )}
                </span>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function ApprovalDetail({
  item,
  tab,
  workspaceName,
  notice,
}: {
  item: PortalApproval;
  tab: InboxTab;
  workspaceName: string;
  /** Said first: what became of the request the client opened. */
  notice?: ReactNode;
}) {
  const waiting = item.state === "waiting";
  const heading = `approval-${item.id}`;
  return (
    <article className="adetail" aria-labelledby={heading}>
      <Link
        className="btn btn-secondary btn-small backbtn"
        href={tab === "decided" ? `${BASE}?tab=decided` : BASE}
      >
        &larr; {tab === "decided" ? "All decided" : "All approvals"}
      </Link>
      <span className="tid">{item.key}</span>
      <h2 id={heading}>{item.title}</h2>
      {notice}
      {item.decision && (
        <div
          className={
            item.state === "approved" ? "decision approved" : "decision changes"
          }
        >
          <p>
            <strong className="tag">
              {item.state === "approved" ? "Approved" : "Changes requested"} by{" "}
              {who(item.decision.by, item.decision.you)}, {item.decision.at}
            </strong>
          </p>
          {item.decision.note && <blockquote>{item.decision.note}</blockquote>}
        </div>
      )}
      {item.state === "replaced" && (
        <div className="decision superseded">
          <p>
            <strong className="tag">
              Replaced by version {item.replacedBy} before anyone decided
            </strong>
            {item.replacedOn && (
              <>
                {" "}
                on <span className="pdate">{item.replacedOn}</span>
              </>
            )}
          </p>
        </div>
      )}
      <dl className="facts2">
        {item.project && (
          <div>
            <dt>Project</dt>
            <dd>{item.project}</dd>
          </div>
        )}
        <div>
          <dt>{waiting ? "Version waiting" : "Version decided"}</dt>
          <dd>Version {item.version}</dd>
        </div>
        <div>
          <dt>Sent by</dt>
          <dd>
            {item.sentBy} on {item.sentOn}
          </dd>
        </div>
        {waiting ? (
          <div>
            <dt>Due</dt>
            <dd>{item.dueDate === null ? "No due date" : dueShort(item.dueDate)}</dd>
          </div>
        ) : (
          <div>
            <dt>Task status now</dt>
            <dd>{item.taskStatus}</dd>
          </div>
        )}
      </dl>
      <Source item={item} workspaceName={workspaceName} />
      <div className="actions">
        {waiting ? (
          <Link className="btn btn-primary" href={`/portal/tasks/${item.key}`}>
            Review and decide
          </Link>
        ) : (
          <Link
            className="btn btn-secondary"
            href={`/portal/tasks/${item.key}`}
          >
            View task
          </Link>
        )}
        {item.source.kind === "file" && (
          <a className="btn btn-secondary" href={fileHref(item)}>
            Download<span className="sr"> {item.source.name}</span>
          </a>
        )}
      </div>
    </article>
  );
}
