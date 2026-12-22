// One row of the task table (S17), shared by /tasks and the dashboard. A
// grouping (S51) drops or renames the column its heading already says.
import Link from "next/link";
import { chipFor } from "@/lib/checklist";
import { PRIORITY_LABELS } from "@/lib/task";
import { columnsFor } from "@/lib/task-groups";
import { APPROVAL_STATE_LABELS } from "@/lib/task-filters";
import type { GroupBy } from "@/lib/task-query";
import type { TaskListRow } from "@/server/work/tasks";
import { RowCheck, RowMark } from "../dashboard/bulk-select";
import { EmailMark, WhatsAppMark } from "./email-mark";
import { StatusPill } from "./pill";
import { RepeatMarker } from "./repeat-marker";
import { SubtaskMarker, SubtaskProgress } from "./subtask-marker";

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
  const chip = task.checklist ? chipFor(task.checklist) : null;
  const triage = task.email?.triage === true;
  return (
    <tr className={triage ? "triage" : undefined}>
      {bulk && (
        <td className="c-sel">
          <RowCheck taskKey={task.key} />
        </td>
      )}
      <td className="tid">{task.key}</td>
      <td className="title">
        <Link href={`/tasks/${task.key}`}>{task.title}</Link>
        {chip && (
          <span
            className={chip.all ? "clmini all" : "clmini"}
            role="img"
            aria-label={chip.name}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="3" width="18" height="18" rx="4" />
              <path d="m8 12.5 3 3 5-6" />
            </svg>
            {chip.label}
          </span>
        )}
        {task.parentKey && <SubtaskMarker parentKey={task.parentKey} />}
        {task.subtasks && <SubtaskProgress subtasks={task.subtasks} />}
        {task.repeat && <RepeatMarker repeat={task.repeat} />}
        {task.email && (
          <div className="emailline">
            <EmailMark />
          </div>
        )}
        {task.reportedDone && (
          <div className="emailline">
            <span className="badge warn">Reported done</span>{" "}
            {task.reportedDone.via === "WhatsApp" ? (
              <WhatsAppMark label="by WhatsApp" />
            ) : (
              <EmailMark label="by email" />
            )}{" "}
            <span className="muted small">
              Reported by {task.reportedDone.by}, {task.reportedDone.at}
            </span>
          </div>
        )}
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
              {task.client ??
                (triage ? (
                  <span className="badge warn">Needs triage</span>
                ) : (
                  "No client"
                ))}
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
      <td data-l="Due">
        {task.late ? (
          <div>
            <span className="urgent">{task.due}</span>
            <span className="sub">
              {task.late} {task.late === 1 ? "day" : "days"} late
            </span>
          </div>
        ) : (
          (task.due ?? "No date")
        )}
      </td>
      <td data-l="Approval">{APPROVAL_STATE_LABELS[task.approval]}</td>
    </tr>
  );
}
