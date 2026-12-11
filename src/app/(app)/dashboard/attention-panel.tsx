// The attention panel (S48): four groups of tasks that may slip, each with its
// full count, its worst five and a link to the list it counts. Each group has
// its own error boundary; a failed group draws no count.
import Link from "next/link";
import {
  allClear,
  countName,
  GROUP_TEXT,
  type AttentionGroup,
} from "@/lib/attention-view";
import { dashboardHref, formatCount } from "@/lib/dashboard";
import { attentionQuery } from "@/lib/task-query";
import type { AttentionPanel as Panel, GroupResult } from "@/server/work/dashboard";
import { GroupBoundary } from "./attention-boundary";

function Group({ group }: { group: AttentionGroup }) {
  const { rule, count, rows } = group;
  const text = GROUP_TEXT[rule];
  const id = `ag-${rule}`;
  return (
    <section className="ag" aria-labelledby={id} data-attention={rule}>
      <header>
        <h3 id={id}>{text.title}</h3>
        <span
          className={count === 0 ? "agcount z" : "agcount"}
          aria-label={countName(count)}
        >
          {formatCount(count)}
        </span>
      </header>
      <p className="aghint">{text.hint}</p>
      {count === 0 ? (
        <p className="agzero">{text.zero}</p>
      ) : (
        <>
          <ul className="aglist">
            {rows.map((row) => (
              <li className="agrow" key={row.key}>
                <Link className="agtitle" href={`/tasks/${row.key}`}>
                  <span className="tid">{row.key}</span> {row.title}
                </Link>
                <span className="agmeta">
                  {row.client
                    ? `${row.client}${row.project ? ` / ${row.project}` : ""}`
                    : "No client"}{" "}
                  &middot; {row.owner}
                </span>
                <span className={row.urgent ? "agwhy urgent" : "agwhy"}>
                  {row.why}
                </span>
              </li>
            ))}
          </ul>
          <div className="agfoot">
            <Link href={dashboardHref(attentionQuery(rule))}>
              View all {countName(count)}
              <span className="sr"> in {text.title}</span>
            </Link>
          </div>
        </>
      )}
    </section>
  );
}

/** Throws what the group threw, so that its own boundary draws the failure. */
function Slot({ result }: { result: GroupResult }) {
  if (!result.ok) throw result.error;
  return <Group group={result.group} />;
}

function Message({ canCreate }: { canCreate: boolean }) {
  return canCreate ? (
    <div className="empty" style={{ marginTop: 0 }}>
      <h3>No tasks yet</h3>
      <p>
        Once tasks are created, anything overdue, stuck in review, waiting on a
        client or not updated for a week shows here.
      </p>
      <Link className="btn btn-primary" href="/tasks/new">
        New task
      </Link>
    </div>
  ) : (
    <div className="empty" style={{ marginTop: 0 }}>
      <h3>No tasks to show</h3>
      <p>A workspace Admin needs to assign you to a client.</p>
    </div>
  );
}

export function AttentionPanel({
  panel,
  canCreate,
}: {
  panel: Panel;
  canCreate: boolean;
}) {
  const { groups, tasks } = panel;
  // Nothing could be read: the panel itself fails, not four groups.
  const failed = groups.find((result) => !result.ok);
  if (failed && !failed.ok && groups.every((result) => !result.ok)) {
    throw failed.error;
  }
  const loaded = groups.flatMap((result) => (result.ok ? [result.group] : []));
  const clear = allClear(loaded);
  return (
    <section className="attn" aria-labelledby="attn-h">
      <div className="sechead">
        <h2 id="attn-h">Needs attention</h2>
      </div>
      {clear && tasks === 0 ? (
        <Message canCreate={canCreate} />
      ) : clear ? (
        <div className="allclear" role="status" data-attention="clear">
          <strong>All clear.</strong> No tasks are overdue, stuck in review,
          waiting on a client or untouched for a week.
        </div>
      ) : (
        <>
          <p className="attn-lead">
            Tasks that may slip. A task can appear in more than one group.
            Completed tasks are never listed. Showing the 5 worst in each group.
          </p>
          <div className="aggrid">
            {groups.map((result) => (
              <GroupBoundary
                key={result.rule}
                id={`ag-${result.rule}`}
                title={GROUP_TEXT[result.rule].title}
                hint={GROUP_TEXT[result.rule].hint}
              >
                <Slot result={result} />
              </GroupBoundary>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
