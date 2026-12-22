// The two views of the approvals inbox (S36 mockup), also drawn while it loads.
import Link from "next/link";
import { countLabel, type InboxTab } from "@/lib/portal-approvals";

export function Tabs({
  tab,
  waiting,
}: {
  /** Null while the page loads: the address is not known there, so neither is current. */
  tab: InboxTab | null;
  /** Null when it is not known: no count is shown. */
  waiting: number | null;
}) {
  return (
    <nav className="tabsnav" aria-label="Approvals views">
      <Link
        href="/portal/approvals"
        aria-current={tab === "waiting" ? "page" : undefined}
      >
        Waiting for you
        {waiting !== null && waiting > 0 && (
          <span className="badge warn">{countLabel(waiting)}</span>
        )}
      </Link>
      <Link
        href="/portal/approvals?tab=decided"
        aria-current={tab === "decided" ? "page" : undefined}
      >
        Decided
      </Link>
    </nav>
  );
}
