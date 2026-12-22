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
import { getChecklist } from "@/server/work/checklist";
import { getClientApproval } from "@/server/work/client-approval";
import { getComments } from "@/server/work/comments";
import { getCustomPanel } from "@/server/work/custom-values";
import { getDeliverable } from "@/server/work/deliverables";
import { getReplyNote } from "@/server/work/email-reply";
import { getEmailSource } from "@/server/work/email-source";
import { getReportOutcome, getReportView } from "@/server/work/report";
import { readAdvancedMode } from "@/server/work/workspace-mode";
import { getTaskPanels, type TaskPanels } from "@/server/work/task-panels";
import { getStatusPanel } from "@/server/work/task-status";
import { getTask, type TaskView } from "@/server/work/tasks";
import { AreaPage } from "../../_components/area-page";
import { PageNotice, PageNoticeProvider } from "../../_components/page-notice";
import { StatusPill } from "../pill";
import { Activity } from "./activity";
import { getSubtasks } from "@/server/work/subtasks";
import { ChecklistLoading, ChecklistPanel } from "./checklist-panel";
import { CustomFieldsLoading, CustomFieldsPanel } from "./custom-fields-panel";
import { SubtasksLoading, SubtasksPanel } from "./subtasks-panel";
import { Comments, CommentsLoading } from "./comments";
import { Deliverable, DeliverableFailed } from "./deliverable";
import { SourceLoading, SourcePanel } from "./email-source";
import { TaskGate } from "./gate";
import { SetClientLink, TriageBanner } from "./triage";
import { ReportBanner, ReportOutcomeNotice } from "./report-banner";
import { EmailMark } from "../email-mark";
import { TaskLoading } from "./loading-task";
import { OnceBanner } from "./once-banner";
import { ReviewDecision } from "./review-decision";
import { SubtaskMarker } from "../subtask-marker";
import { RepeatMarker } from "../repeat-marker";
import { RepeatPanel } from "./repeat-panel";
import { getRepeatPanel } from "@/server/work/rule-pages";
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
    repeatPanel,
    advanced,
    replyNote,
    reportView,
    reportOutcome,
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
    // A failure leaves only the Repeat panel out.
    getRepeatPanel(actor, id).catch((error) => {
      logFailure("repeat-panel-failed", error);
      return null;
    }),
    // Custom fields are drawn in Advanced mode only, and never for a Client
    // (E08 S69); a failed read leaves the panel out here and in its own section.
    readAdvancedMode(actor).catch((error) => {
      logFailure("advanced-mode-read-failed", error);
      return false;
    }),
    // A reply that changed nothing (E10 S85); a failure only leaves the note out.
    getReplyNote(actor, id).catch((error) => {
      logFailure("reply-note-failed", error);
      return null;
    }),
    // Who may confirm a reported Done (E10 S86); a failure leaves the buttons out.
    getReportView(actor, id).catch((error) => {
      logFailure("report-view-failed", error);
      return null;
    }),
    // What the reporter is told about the decision, until they close it.
    getReportOutcome(actor, id).catch((error) => {
      logFailure("report-outcome-failed", error);
      return null;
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
        {task.parent && (
          <>
            {" / "}
            <Link href={`/tasks/${task.parent.key}`}>{task.parent.key}</Link>
          </>
        )}
      </p>
      {task.triage && (
        <TriageBanner
          screen={shared.screen}
          taskKey={task.key}
          canSetClient={task.canSetClient}
        />
      )}
      {task.reportedDone && (
        <ReportBanner
          screen={shared.screen}
          taskKey={task.key}
          reported={task.reportedDone}
          view={reportView}
          seeHistory={`/tasks/${task.key}?tab=history`}
        />
      )}
      {reportOutcome && (
        <ReportOutcomeNotice screen={shared.screen} outcome={reportOutcome} />
      )}
      {replyNote && (
        <div className="alert alert-warning er-note" role="note">
          <WarnIcon />
          <div>
            <p>
              <strong>
                {replyNote.channel === "WHATSAPP"
                  ? replyNote.you
                    ? "Your WhatsApp message did not change this task."
                    : `A WhatsApp message from ${replyNote.by} did not change this task.`
                  : replyNote.you
                    ? "Your email reply did not change this task."
                    : `An email reply from ${replyNote.by} did not change this task.`}
              </strong>{" "}
              {replyNote.reason === "closed"
                ? `${replyNote.key} was already completed, so it was left as it is.`
                : replyNote.you
                  ? `You can view ${replyNote.key} but cannot edit it, so nothing was changed.`
                  : `${replyNote.by} can view ${replyNote.key} but cannot edit it, so nothing was changed.`}{" "}
              {replyNote.channel === "WHATSAPP"
                ? "Nobody was answered on WhatsApp."
                : "Nobody was emailed back."}
            </p>
            <div className="actions">
              <Link className="btn btn-secondary btn-small" href={`/tasks/${task.key}?tab=history`}>
                See History
              </Link>
            </div>
          </div>
        </div>
      )}
      <div className="phead">
        <div>
          <h1>{task.title}</h1>
          <p>
            <span className="tid">{task.key}</span> &nbsp;{" "}
            <StatusPill status={task.status} />
            {task.reportedDone && (
              <>
                {" "}
                <span className="badge warn">
                  <FlagIcon small /> Reported done
                </span>
              </>
            )}
            {task.triage && (
              <>
                {" "}
                <span className="badge warn">Needs triage</span>
              </>
            )}
            {task.fromEmail && (
              <>
                {" "}
                <EmailMark label="From email" />
              </>
            )}
            {(actor.role === "MEMBER" || actor.role === "GUEST") &&
              panels.watchers.some((watcher) => watcher.you) && (
                <>
                  {" "}
                  <span className="badge plain watching">Watching</span>
                </>
              )}
          </p>
          {task.parent && <SubtaskMarker parentKey={task.parent.key} />}
          {task.repeat && (
            <>
              <RepeatMarker repeat={task.repeat} />
              <p className="rc-madeby">
                Created by rule {task.repeat.number}
                {task.repeat.on ? ` on ${task.repeat.on}` : ""}. Changes to this task do not
                change the rule.
              </p>
            </>
          )}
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
            title={task.title}
            panel={statusPanel}
            category={task.status.category}
            approval={approval}
          />
        </div>
        {task.fromEmail && (
          <Suspense fallback={<SourceLoading />}>
            <SourceSection actor={actor} {...shared} />
          </Suspense>
        )}
        <section className="panel">
          <h2>Description</h2>
          {task.description ? (
            <p>{task.description}</p>
          ) : (
            <p className="muted">No description.</p>
          )}
        </section>
        <Suspense fallback={<ChecklistLoading />}>
          <ChecklistSection actor={actor} {...shared} />
        </Suspense>
        <Suspense fallback={<SubtasksLoading />}>
          <SubtasksSection actor={actor} {...shared} />
        </Suspense>
        {advanced && (
          <Suspense fallback={<CustomFieldsLoading />}>
            <CustomFieldsSection actor={actor} {...shared} />
          </Suspense>
        )}
        <div className="side">
          <Details task={task} />
          {repeatPanel && <RepeatPanel panel={repeatPanel} />}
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
          // A "See History" link (E10 S85) opens the tab even from this same page.
          key={tab === "history" ? "history" : "comments"}
          history={panels.history}
          startAt={tab === "history" ? "History" : "Comments"}
          revision={[
            ...panels.watchers,
            ...panels.tags,
            ...(deliverable === "failed" ? [] : deliverable.versions),
            // Setting the client of a task an email made writes history too.
            { id: `client-${task.client?.id ?? "none"}-${task.owner}` },
            // Adding or completing a subtask writes history too.
            ...(task.subtasks
              ? [{ id: `sub-${task.subtasks.done}-${task.subtasks.total}` }]
              : []),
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

function FlagIcon({ small = false }: { small?: boolean }) {
  const size = small ? 14 : 18;
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 21V4m0 1h12l-2 4 2 4H5" />
    </svg>
  );
}

function WarnIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3l10 18H2zM12 10v5m0 3v.01" />
    </svg>
  );
}

/** Apart from the page, like the checklist: a failure leaves the rest working. */
async function SourceSection({
  actor,
  screen,
  taskKey,
}: {
  actor: WorkActor;
  screen: string;
  taskKey: string;
}) {
  const read = await getEmailSource(actor, taskKey).catch((error) => {
    logFailure("email-source-load-failed", error);
    return null;
  });
  if (read && read.status !== "ok") return null;
  return (
    <SourcePanel
      screen={screen}
      taskKey={taskKey}
      initial={read ? read.source : null}
    />
  );
}

/** Apart from the page: a failure here leaves the task and its other panels working. */
async function ChecklistSection({
  actor,
  screen,
  taskKey,
}: {
  actor: WorkActor;
  screen: string;
  taskKey: string;
}) {
  const initial = await getChecklist(actor, taskKey).catch((error) => {
    logFailure("checklist-load-failed", error);
    return null;
  });
  return <ChecklistPanel screen={screen} taskKey={taskKey} initial={initial} />;
}

/** Apart from the page, like the checklist: a failure leaves the rest working. */
async function SubtasksSection({
  actor,
  screen,
  taskKey,
}: {
  actor: WorkActor;
  screen: string;
  taskKey: string;
}) {
  const initial = await getSubtasks(actor, taskKey).catch((error) => {
    logFailure("subtasks-load-failed", error);
    return null;
  });
  return <SubtasksPanel screen={screen} taskKey={taskKey} initial={initial} />;
}

/** Apart from the page, like the checklist: a failure leaves the rest working. */
async function CustomFieldsSection({
  actor,
  screen,
  taskKey,
}: {
  actor: WorkActor;
  screen: string;
  taskKey: string;
}) {
  const initial = await getCustomPanel(actor, taskKey).catch((error) => {
    logFailure("custom-fields-load-failed", error);
    return "failed" as const;
  });
  if (initial === null) return null;
  return <CustomFieldsPanel screen={screen} taskKey={taskKey} initial={initial} />;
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
    [
      "Due date",
      task.dueByEmail ? (
        <>
          <strong>{date(task.dueDate)}</strong>
          <span className="ctx">
            Was {task.dueByEmail.was}. Changed by{" "}
            {task.dueByEmail.via === "WHATSAPP" ? "WhatsApp" : "email"}, {task.dueByEmail.at}.{" "}
            <Link href={`/tasks/${task.key}?tab=history`}>See History</Link>
          </span>
        </>
      ) : (
        date(task.dueDate)
      ),
    ],
    [
      "Client",
      task.client ? (
        linked("clients", task.client)
      ) : task.triage ? (
        <>
          <span className="badge warn">Needs triage</span>
          <br />
          <span className="muted">No client yet</span>
          {task.canSetClient && (
            <>
              <br />
              <SetClientLink />
            </>
          )}
        </>
      ) : (
        "No client"
      ),
    ],
    ["Project", task.project ? linked("projects", task.project) : "No project"],
    ["Visibility", VISIBILITY_LABELS[task.visibility]],
    ...(task.subtasks
      ? ([
          [
            "Subtasks",
            `${task.subtasks.done} of ${task.subtasks.total} done`,
          ],
        ] as [string, ReactNode][])
      : []),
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
