// A table of due tasks (S25 mockup), as the task list's rows without paging.
import Link from "next/link";
import { PRIORITY_LABELS } from "@/lib/task";
import type { WorkRow } from "@/server/work/my-work";
import type { StatusChoice } from "@/server/work/task-status";
import { StatusPill } from "../tasks/pill";
import { RepeatMarker } from "../tasks/repeat-marker";
import { SubtaskMarker, SubtaskProgress } from "../tasks/subtask-marker";
import { RowStatus } from "./row-status";

const overdue = (days: number) =>
  `${days} ${days === 1 ? "day" : "days"} overdue`;

export function WorkTable({
  rows,
  showClient,
  caption,
  screen,
  choices,
}: {
  rows: WorkRow[];
  showClient: boolean;
  caption: string;
  /** The membership the page is drawn for; sent back with each change. */
  screen: string;
  choices: StatusChoice[];
}) {
  return (
    <div className="taskwrap menus">
      <table className={showClient ? "tasks" : "tasks noclient"}>
        <caption className="sr">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="c-id">
              ID
            </th>
            <th scope="col">Title</th>
            {showClient && (
              <th scope="col" className="c-client">
                Client / project
              </th>
            )}
            <th scope="col" className="c-status">
              Status
            </th>
            <th scope="col" className="c-pri">
              Priority
            </th>
            <th scope="col" className="c-due">
              Due
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((task) => (
            <tr key={task.key}>
              <td className="tid">
                <Link
                  href={`/tasks/${task.key}`}
                  aria-label={`Open task ${task.key}`}
                >
                  {task.key}
                </Link>
              </td>
              <td className="title">
                <Link href={`/tasks/${task.key}`}>{task.title}</Link>
                {task.parentKey && <SubtaskMarker parentKey={task.parentKey} />}
                {task.subtasks && <SubtaskProgress subtasks={task.subtasks} />}
                {task.repeat && <RepeatMarker repeat={task.repeat} />}
              </td>
              {showClient && (
                <td data-l="Client">
                  <div>
                    {task.client ?? "No client"}
                    {task.project && (
                      <span className="sub">{task.project}</span>
                    )}
                  </div>
                </td>
              )}
              <td data-l="Status">
                <div>
                  {choices.length > 0 ? (
                    <RowStatus
                      screen={screen}
                      taskKey={task.key}
                      title={task.title}
                      version={task.version}
                      status={{
                        id: task.statusId,
                        name: task.status.name,
                        category: task.status.category,
                      }}
                      hasDeliverable={task.hasDeliverable}
                      waitingForReviewer={task.waitingForReviewer}
                      choices={choices}
                    />
                  ) : (
                    <StatusPill status={task.status} />
                  )}
                </div>
              </td>
              <td data-l="Priority">
                <span
                  className={task.priority === "URGENT" ? "urgent" : undefined}
                >
                  {PRIORITY_LABELS[task.priority]}
                </span>
              </td>
              <td data-l="Due">
                {task.due}
                {task.overdueDays > 0 && (
                  <span className="late">{overdue(task.overdueDays)}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
