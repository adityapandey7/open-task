// One Shared task as a client sees it (S33 mockup): only Shared fields, the
// versions the team shared, and Shared comments. Nothing here edits status or
// dates.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { dueFull, isOverdue, pillClass } from "@/lib/portal";
import { localToday } from "@/lib/work-day";
import type { PortalViewer } from "@/server/auth/viewer";
import { logFailure } from "@/server/log";
import {
  getPortalComments,
  getPortalDecision,
  getPortalDeliverable,
  getPortalTask,
} from "@/server/portal/read";
import { PortalPage } from "../../../_components/portal-page";
import { TaskLoading } from "../../../_components/portal-states";
import { RetryButton } from "../../../_components/retry-button";
import { Comments } from "./comments";
import { DecisionPanel } from "./decision-panel";
import { Versions } from "./versions";

// Not the task's title: the tab must say nothing before access is checked.
export const metadata: Metadata = {
  title: "Task - Open Task",
};

type Params = Promise<{ id: string }>;

export default function PortalTaskPage({ params }: { params: Params }) {
  return (
    <PortalPage fallback={<TaskLoading />}>
      {(viewer) => <Task viewer={viewer} params={params} />}
    </PortalPage>
  );
}

async function Task({
  viewer,
  params,
}: {
  viewer: PortalViewer;
  params: Params;
}) {
  const { actor, workspaceName } = viewer;
  const { id } = await params;
  const loaded = await Promise.all([
    getPortalTask(actor, id),
    // A failure here leaves the rest of the page showing.
    getPortalDeliverable(actor, id).catch((error) => {
      logFailure("portal-deliverable-load-failed", error);
      return "failed" as const;
    }),
    // Only the decision panel fails with this; the rest of the page shows.
    getPortalDecision(actor, id).catch((error) => {
      logFailure("portal-decision-load-failed", error);
      return "failed" as const;
    }),
  ]).catch((error) => {
    logFailure("portal-task-load-failed", error);
    return "failed" as const;
  });
  if (loaded === "failed") {
    return (
      <>
        <p className="crumb">
          <Link href="/portal/projects">Projects</Link>
        </p>
        <div className="alert alert-danger" role="alert">
          <strong>We could not load this task.</strong> Check your connection
          and try again.
          <div className="actions">
            <RetryButton />
          </div>
        </div>
      </>
    );
  }
  const [task, deliverable, decision] = loaded;
  if (!task || !deliverable) notFound();
  const project = task.project ?? "General";
  const overdue = isOverdue(task.dueDate, task.category, localToday(new Date()));

  return (
    <>
      <p className="crumb">
        <Link href="/portal/projects">Projects</Link> / {project}
      </p>
      <div className="thead">
        <span className="tid">{task.key}</span>
        <h1>{task.title}</h1>
      </div>
      <div className="detail">
        <aside className="panel side" aria-label="Details">
          <dl>
            <div>
              <dt>Status</dt>
              <dd>
                <span className={pillClass(task.category)}>{task.status}</span>
              </dd>
            </div>
            <div>
              <dt>Due date</dt>
              <dd>
                {task.dueDate === null ? (
                  "No due date"
                ) : overdue ? (
                  <span className="flag">
                    {dueFull(task.dueDate)} · Overdue
                  </span>
                ) : (
                  dueFull(task.dueDate)
                )}
              </dd>
            </div>
            <div>
              <dt>Project</dt>
              <dd>{project}</dd>
            </div>
          </dl>
          <p className="hint" style={{ marginTop: 12 }}>
            {workspaceName} keeps status and dates up to date.
          </p>
        </aside>
        {decision === "failed" ? (
          <section className="panel decide col1" aria-label="Your decision">
            <h2>Your decision</h2>
            <div className="alert alert-danger" role="alert">
              <strong>We could not load this request.</strong> Check your
              connection and try again. Nothing has been changed.
            </div>
            <div className="actions">
              <RetryButton />
            </div>
          </section>
        ) : (
          decision && (
            <DecisionPanel
              screen={actor.membershipId}
              taskKey={task.key}
              taskTitle={task.title}
              workspaceName={workspaceName}
              companyName={viewer.companyName}
              panel={decision}
            />
          )
        )}
        <section className="panel col1" aria-label="Description">
          <h2>Description</h2>
          {task.description ? (
            <p>{task.description}</p>
          ) : (
            <p className="muted">No description.</p>
          )}
        </section>
        <Versions
          versions={deliverable === "failed" ? "failed" : deliverable.versions}
        />
        <Suspense fallback={<CommentsLoading />}>
          <Thread
            screen={actor.membershipId}
            taskKey={task.key}
            viewer={viewer}
          />
        </Suspense>
      </div>
    </>
  );
}

function CommentsLoading() {
  return (
    <section className="panel col1" aria-label="Comments" aria-busy="true">
      <h2>Comments</h2>
      <div aria-hidden="true">
        {["40%", "90%", "70%", "35%"].map((width) => (
          <span className="skel" key={width} style={{ width }} />
        ))}
      </div>
      <p className="muted" role="status">
        Loading comments...
      </p>
    </section>
  );
}

/** Apart from the page, so that the task shows while these load, or fail to. */
async function Thread({
  screen,
  taskKey,
  viewer: { actor, workspaceName, companyName },
}: {
  screen: string;
  taskKey: string;
  viewer: PortalViewer;
}) {
  const initial = await getPortalComments(actor, taskKey).catch((error) => {
    logFailure("portal-comments-load-failed", error);
    return null;
  });
  return (
    <Comments
      screen={screen}
      taskKey={taskKey}
      workspaceName={workspaceName}
      companyName={companyName}
      initial={initial}
    />
  );
}
