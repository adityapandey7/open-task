// The task table, flat or grouped (S51), shared by /tasks and the dashboard.
// Grouped, each group is its own body: a heading with the group's full count,
// its rows on this page, and, when the group goes on, a line that says so.
import type { ReactNode } from "react";
import {
  columnsFor,
  GROUP_LABELS,
  groupCountText,
  pageNote,
} from "@/lib/task-groups";
import { formatCount } from "@/lib/dashboard";
import type { DueOrder } from "@/lib/task-list";
import type { GroupBy } from "@/lib/task-query";
import type { TaskList } from "@/server/work/tasks";
import { HeaderCheck } from "../dashboard/bulk-select";
import { StatusPill } from "./pill";
import { TaskRow } from "./task-row";

export function TaskTable({
  list,
  order,
  dueSort,
  bulk = false,
}: {
  list: TaskList;
  order: DueOrder;
  /** The due date header's control: a button, or a link on the dashboard. */
  dueSort: ReactNode;
  /** A column of checkboxes for the bulk bar (S54); inside its provider only. */
  bulk?: boolean;
}) {
  const grouping = list.grouping ?? null;
  const by: GroupBy | null = grouping?.by ?? null;
  const columns = columnsFor(by);
  const span =
    6 + (columns.place ? 1 : 0) + (columns.status ? 1 : 0) + (bulk ? 1 : 0);
  return (
    <table className="tasks">
      {by && <caption className="sr">Tasks grouped by {GROUP_LABELS[by].toLowerCase()}</caption>}
      <thead>
        <tr>
          {bulk && (
            <th scope="col" className="c-sel">
              <HeaderCheck />
            </th>
          )}
          <th scope="col" className="c-id">
            ID
          </th>
          <th scope="col">Title</th>
          {columns.place && (
            <th scope="col" className="c-client">
              {columns.place}
            </th>
          )}
          <th scope="col" className="c-owner">
            {columns.person}
          </th>
          {columns.status && (
            <th scope="col" className="c-status">
              Status
            </th>
          )}
          <th scope="col" className="c-pri">
            Priority
          </th>
          <th
            scope="col"
            className="c-due"
            aria-sort={order === "soonest" ? "ascending" : "descending"}
          >
            {dueSort}
          </th>
          <th scope="col" className="c-appr">
            Approval
          </th>
        </tr>
      </thead>
      {grouping ? (
        grouping.sections.map((section) => {
          const next = section.before + section.rows.length;
          const left = section.count - next;
          const note = pageNote(
            { count: section.count, shown: section.rows.length },
            list.pages,
          );
          return (
            <tbody key={section.key ?? "none"} data-group={section.name}>
              <tr className="gh">
                <th colSpan={span} scope="rowgroup">
                  <div className="ghin">
                    <span className="gname">
                      {by === "status" && section.rows.length > 0 ? (
                        // Its first row carries the status, so its colour too. (No
                        // row: the last one moved on between the count and the read.)
                        <StatusPill status={section.rows[0].status} />
                      ) : (
                        section.name
                      )}
                    </span>
                    {section.sub && <span className="gsub">{section.sub}</span>}
                    <span className="gcount">
                      {groupCountText(section.count, formatCount)}
                    </span>
                    {section.before > 0 && (
                      <span className="gnote">continued</span>
                    )}
                    {note && <span className="gnote">{note}</span>}
                  </div>
                </th>
              </tr>
              {section.rows.map((task) => (
                <TaskRow key={task.key} task={task} group={by} bulk={bulk} />
              ))}
              {left > 0 && (
                <tr className="gend">
                  <td colSpan={span}>
                    Continues on page {list.page + 1}: {formatCount(left)} more{" "}
                    {section.name} {left === 1 ? "task" : "tasks"}
                  </td>
                </tr>
              )}
            </tbody>
          );
        })
      ) : (
        <tbody>
          {list.rows.map((task) => (
            <TaskRow key={task.key} task={task} bulk={bulk} />
          ))}
        </tbody>
      )}
    </table>
  );
}
