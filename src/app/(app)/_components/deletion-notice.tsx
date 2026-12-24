// Above every staff page while the workspace waits to be deleted (E11 S146). It
// cannot be closed. Client users do not see it: the portal has a layout of its own.
import Link from "next/link";
import { localFullWeekdayDay } from "@/lib/dates";
import { DELETE_WORKSPACE_PATH } from "@/lib/workspace-deletion";

export function DeletionNotice({
  dueAt,
  plannedBy,
  workspaceName,
  mayCancel,
}: {
  dueAt: Date;
  plannedBy: string;
  workspaceName: string;
  mayCancel: boolean;
}) {
  return (
    <div className="dw-bar" role="note" aria-label="Planned deletion">
      <p>
        <strong>This workspace will be deleted on {localFullWeekdayDay(dueAt)}.</strong>{" "}
        {mayCancel
          ? `${plannedBy} asked for it.`
          : `Save what you need. Questions? Ask an Admin of ${workspaceName}.`}
      </p>
      {mayCancel && <Link href={DELETE_WORKSPACE_PATH}>See or cancel</Link>}
    </div>
  );
}
