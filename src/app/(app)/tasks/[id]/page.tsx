// One task, read only, with one action (S16 mockup), its watchers and tags
// (S18), comments (S19), history (S20) and deliverable (S22).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { fullDay } from "@/lib/dates";
import { PRIORITY_LABELS, VISIBILITY_LABELS } from "@/lib/task";
import type { Viewer } from "@/server/auth/viewer";
import { logFailure } from "@/server/log";
import type { WorkActor } from "@/server/work/actor";
import { getClientApproval } from "@/server/work/client-approval";
import { getComments } from "@/server/work/comments";
import { getDeliverable } from "@/server/work/deliverables";
import { getTaskPanels, type TaskPanels } from "@/server/work/task-panels";
import { getStatusPanel } from "@/server/work/task-status";
import { getTask, type TaskView } from "@/server/work/tasks";
import { AreaPage } from "../../_components/area-page";
import { PageNotice, PageNoticeProvider } from "../../_components/page-notice";
import { StatusPill } from "../pill";
import { Activity } from "./activity";
import { Comments, CommentsLoading } from "./comments";
import { Deliverable, DeliverableFailed } from "./deliverable";
import { TaskGate } from "./gate";
import { TaskLoading } from "./loading-task";
import { OnceBanner } from "./once-banner";
import { ReviewDecision } from "./review-decision";
import { StatusPanel } from "./status-panel";
import { Tags, Watchers } from "./watchers-tags";

// Not the task's title: the tab must say nothing before access is checked.
export const metadata: Metadata = {
  title: "Task - Open Task",
};

type Params = Promise<{ id: string }>;
type Search = Promise<{
  created?: string | string[];
  saved?: string | string[];
  tab?: string | string[];
}>;

export default function TaskPage(props: {
  params: Params;
  searchParams: Search;
}) {
  return (
    <AreaPage area="tasks" fallback={<TaskLoading />}>
      {(viewer) => <Task viewer={viewer} {...props} />}
    </AreaPage>
  );
}

async function Task({
  viewer: { actor },
  params,
  searchParams,
}: {
  viewer: Viewer;
  params: Params;
  searchParams: Search;
}) {
  const { id } = await params;
  const [
    task,
    panels,
    deliverable,
    statusPanel,
    approval,
    { created, saved, tab },
  ] = await Promise.all([
    getTask(actor, id),
    getTaskPanels(actor, id),
    // A failure here leaves the rest of the page showing.
    getDeliverable(actor, id).catch((error) => {
      logFailure("deliverable-load-failed", error);
      return "failed" as const;
    }),
    getStatusPanel(actor, id),
    // The same: only Send to client and the approval panel are then left out.
    getClientApproval(actor, id).catch((error) => {
      logFailure("approval-load-failed", error);
      return "failed" as const;
    }),
    searchParams,
  ]);
  if (!task || !panels || !deliverable || !statusPanel || !approval) notFound();
  const shared = { screen: actor.membershipId, taskKey: task.key };

  return (
    <TaskGate key={task.key}>
      <PageNoticeProvider>
      <PageNotice />
      {created !== undefined && (
        <OnceBanner
          title={`${task.key} created`}
          text={`and assigned to ${task.owner}.`}
        />
      )}
      {saved !== undefined && <OnceBanner title="Changes saved." text="" />}
      {task.ownerDeactivated && task.edit === "details" && (
        <div className="alert alert-warning" role="note">
          <strong>The owner is deactivated.</strong> Choose a new owner so this
          task does not stall.
        </div>
      )}
      <p className="crumb">
        <Link href="/tasks">Tasks</Link>
      </p>
      <div className="phead">
        <div>
          <h1>{task.title}</h1>
          <p>
            <span className="tid">{task.key}</span> &nbsp;{" "}
            <StatusPill status={task.status} />
            {(actor.role === "MEMBER" || actor.role === "GUEST") &&
              panels.watchers.some((watcher) => watcher.you) && (
                <>
                  {" "}
                  <span className="badge plain watching">Watching</span>
                </>
              )}
          </p>
        </div>
        {task.edit && (
          <Link className="btn btn-secondary" href={`/tasks/${task.key}/edit`}>
            {task.edit === "details" ? "Edit task" : "Update status and dates"}
          </Link>
        )}
      </div>
      <div className="detail task">
        <div className="zone">
          {statusPanel.decision && (
            <ReviewDecision
              screen={shared.screen}
              taskKey={task.key}
              version={statusPanel.version}
              decision={statusPanel.decision}
              title={task.title}
              client={task.client?.name ?? null}
              statusName={statusPanel.current.name}
            />
          )}
          <StatusPanel
            screen={shared.screen}
            taskKey={task.key}
            panel={statusPanel}
            category={task.status.category}
            approval={approval}
          />
        </div>
        <section className="panel">
          <h2>Description</h2>
          {task.description ? (
            <p>{task.description}</p>
          ) : (
            <p className="muted">No description.</p>
          )}
        </section>
        <div className="side">
          <Details task={task} />
          <Watchers {...shared} watchers={panels.watchers} edit={panels.edit} />
          <Tags {...shared} tags={panels.tags} edit={panels.edit} />
        </div>
        {deliverable === "failed" ? (
          <DeliverableFailed />
        ) : (
          <Deliverable {...shared} {...deliverable} />
        )}
        <Activity
          {...shared}
          history={panels.history}
          startAt={tab === "history" ? "History" : "Comments"}
          revision={[
            ...panels.watchers,
            ...panels.tags,
            ...(deliverable === "failed" ? [] : deliverable.versions),
            // Sending and withdrawing write history too.
            ...(approval !== "failed" && approval.pending
              ? [{ id: approval.pending.id }]
              : []),
          ]
            .map((item) => item.id)
            .join()}
        >
          <Suspense fallback={<CommentsLoading />}>
            <Thread actor={actor} {...shared} panels={panels} />
          </Suspense>
        </Activity>
      </div>
      </PageNoticeProvider>
    </TaskGate>
  );
}

/** Apart from the page, so that the task shows while these load, or fail to. */
async function Thread({
  actor,
  screen,
  taskKey,
  panels: { composer, seesInternal, internalTask },
}: {
  actor: WorkActor;
  screen: string;
  taskKey: string;
  panels: TaskPanels;
}) {
  const initial = await getComments(actor, taskKey).catch((error) => {
    logFailure("comments-load-failed", error);
    return null;
  });
  return (
    <Comments
      screen={screen}
      taskKey={taskKey}
      initial={initial}
      composer={composer}
      seesInternal={seesInternal}
      internalTask={internalTask}
    />
  );
}

function Details({ task }: { task: TaskView }) {
  const date = (value: Date | null) => (value ? fullDay(value) : "Not set");
  const linked = (
    area: "clients" | "projects",
    record: { id: string; name: string },
  ) =>
    task.canOpenClient ? (
      <Link href={`/${area}/${record.id}`}>{record.name}</Link>
    ) : (
      record.name
    );
  const facts: [string, ReactNode][] = [
    [
      "Owner",
      task.ownerDeactivated ? (
        <>
          {task.owner} <span className="flag">(deactivated)</span>
        </>
      ) : (
        task.owner
      ),
    ],
    ["Assigned by", task.assignedBy],
    ["Priority", PRIORITY_LABELS[task.priority]],
    ["Start date", date(task.startDate)],
    ["Due date", date(task.dueDate)],
    ["Client", task.client ? linked("clients", task.client) : "No client"],
    ["Project", task.project ? linked("projects", task.project) : "No project"],
    ["Visibility", VISIBILITY_LABELS[task.visibility]],
  ];
  return (
    <section className="panel" aria-label="Task details">
      <dl>
        {facts.map(([term, value]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
