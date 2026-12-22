"use client";

// The status of one My Work row, changed in one tap without opening the task.
import { useLayoutEffect, useRef, useState } from "react";
import { completedAnyway } from "@/lib/subtasks";
import type { OpenSubtask, StatusChoice } from "@/server/work/task-status";
import { CompleteDialog } from "../_components/complete-dialog";
import { usePageNotice } from "../_components/page-notice";
import {
  NEEDS_DELIVERABLE,
  StatusMenu,
  WAITING_FOR_REVIEWER,
} from "../_components/status-menu";
import { useFocusNext } from "../_components/use-focus-next";
import { useAction } from "../people/use-action";
import { setTaskStatus } from "../tasks/[id]/actions";

type Status = { id: string; name: string; category: StatusChoice["category"] };

export function RowStatus({
  screen,
  taskKey,
  title,
  version,
  status,
  hasDeliverable,
  waitingForReviewer,
  choices,
}: {
  screen: string;
  taskKey: string;
  /** For the warning before completing a parent with open subtasks. */
  title?: string;
  version: number;
  status: Status;
  hasDeliverable: boolean;
  waitingForReviewer: boolean;
  choices: StatusChoice[];
}) {
  // What was just saved, until the refreshed page brings the stored version.
  const [saved, setSaved] = useState<{ version: number; status: Status } | null>(
    null,
  );
  const [failed, setFailed] = useState<string | null>(null);
  const [just, setJust] = useState(false);
  const [ask, setAsk] = useState<{
    statusId: string;
    open: OpenSubtask[];
  } | null>(null);
  const [askFailed, setAskFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { busy, run } = useAction();
  const focusNext = useFocusNext();
  const notify = usePageNotice();
  const current = saved?.version === version ? saved.status : status;

  // A completed task leaves My Work, and its row takes the focus with it: the
  // page area gets it then, where "Skip to content" also goes.
  useLayoutEffect(() => {
    const root = rootRef.current;
    return () => {
      if (!root?.contains(document.activeElement)) return;
      document.getElementById("content")?.focus({ preventScroll: true });
    };
  }, []);

  /** Back to the status control once the dialog is gone. */
  const focusStatus = () =>
    focusNext(() => rootRef.current?.querySelector<HTMLElement>(".sbtn"));

  function change(statusId: string, confirmed = false) {
    const choice = choices.find((one) => one.id === statusId);
    if (!choice) return;
    setFailed(null);
    setAskFailed(false);
    void run(
      () =>
        setTaskStatus(
          screen,
          taskKey,
          statusId,
          version,
          confirmed ? true : undefined,
        ),
      (result) => {
        // Completing a parent with open subtasks: nothing was saved; ask first.
        if (result.status === "open-subtasks") {
          return setAsk({ statusId, open: result.open });
        }
        setAsk(null);
        if (result.status === "ok") {
          setSaved({
            version,
            status: { id: choice.id, name: result.name, category: choice.category },
          });
          notify({
            tone: "info",
            title: result.openSubtasks
              ? completedAnyway(taskKey, result.name, result.openSubtasks)
              : `${taskKey} is now ${result.name}.`,
          });
          setJust(true);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setJust(false), 2500);
          if (confirmed) focusStatus();
        } else if (result.status === "changed") {
          notify({
            tone: "warning",
            title: `${taskKey} changed. Showing the latest.`,
          });
        } else if (result.status === "needs-deliverable") {
          notify({
            tone: "danger",
            title: `${taskKey} was not changed.`,
            text: NEEDS_DELIVERABLE,
          });
        } else if (result.status === "review-pending") {
          notify({
            tone: "danger",
            title: `${taskKey} was not changed.`,
            text: WAITING_FOR_REVIEWER,
          });
        } else {
          notify({
            tone: "danger",
            title: `${taskKey} was not changed.`,
            text: "You can no longer change its status.",
          });
        }
      },
      () => (confirmed ? setAskFailed(true) : setFailed(statusId)),
    );
  }

  return (
    <div
      className={just ? "rowstatus just" : "rowstatus"}
      data-busy={busy ? "true" : undefined}
      ref={rootRef}
    >
      {ask && (
        <CompleteDialog
          taskKey={taskKey}
          title={title}
          open={ask.open}
          statusName={current.name}
          busy={busy}
          failed={askFailed}
          onConfirm={() => change(ask.statusId, true)}
          onClose={() => {
            setAsk(null);
            setAskFailed(false);
            focusStatus();
          }}
        />
      )}
      <StatusMenu
        taskKey={taskKey}
        current={current}
        choices={choices}
        hasDeliverable={hasDeliverable}
        waitingForReviewer={waitingForReviewer && current.id === status.id}
        saving={busy}
        onChoose={change}
      />
      {failed && (
        <p className="rowmsg alert alert-danger" role="alert">
          {taskKey} did not save. Its status is still {current.name}.{" "}
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => change(failed)}
          >
            Try again
          </button>
        </p>
      )}
    </div>
  );
}
