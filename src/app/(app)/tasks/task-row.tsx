// One row of the task table (S17), shared by /tasks and the dashboard. A
// grouping (S51) drops or renames the column its heading already says.
import Link from "next/link";
import { PRIORITY_LABELS } from "@/lib/task";
import { columnsFor } from "@/lib/task-groups";
import { APPROVAL_STATE_LABELS } from "@/lib/task-filters";
import type { GroupBy } from "@/lib/task-query";
import type { TaskListRow } from "@/server/work/tasks";
import { RowCheck, RowMark } from "../dashboard/bulk-select";
import { StatusPill } from "./pill";

export function TaskRow({
  task,
  group = null,
  bulk = false,
}: {
  task: TaskListRow;
  group?: GroupBy | null;
  /** The checkbox of the bulk bar (S54) and what a bulk request left here. */
  bulk?: boolean;
}) {
  const columns = columnsFor(group);
  return (
    <tr>
      {bulk && (
        <td className="c-sel">
          <RowCheck taskKey={task.key} />
        </td>
      )}
      <td className="tid">{task.key}</td>
      <td className="title">
        <Link href={`/tasks/${task.key}`}>{task.title}</Link>
        {task.watching && (
          <>
            {" "}
            <span className="badge plain watching">Watching</span>
          </>
        )}
        {task.tags.length > 0 && (
          <ul className="ttags" aria-label="Tags">
            {task.tags.map((tag) => (
              <li key={tag} className="ttag">
                {tag}
              </li>
            ))}
          </ul>
        )}
        {bulk && <RowMark taskKey={task.key} />}
      </td>
      {columns.place === "Project" ? (
        <td data-l="Project">
          <div>{task.project ?? "No project"}</div>
        </td>
      ) : (
        columns.place && (
          <td data-l="Client">
            <div>
              {task.client ?? "No client"}
              {task.project && <span className="sub">{task.project}</span>}
            </div>
          </td>
        )
      )}
      <td data-l={columns.person}>
        {group === "assignee" ? task.assignedBy : task.owner}
      </td>
      {columns.status && (
        <td data-l="Status">
          <div>
            <StatusPill status={task.status} />
          </div>
        </td>
      )}
      <td data-l="Priority">
        <span className={task.priority === "URGENT" ? "urgent" : undefined}>
          {PRIORITY_LABELS[task.priority]}
        </span>
      </td>
      <td data-l="Due">{task.due ?? "No date"}</td>
      <td data-l="Approval">{APPROVAL_STATE_LABELS[task.approval]}</td>
    </tr>
  );
}
