"use client";

// The status of one My Work row, changed in one tap without opening the task.
import { useRef, useState } from "react";
import type { StatusChoice } from "@/server/work/task-status";
import { usePageNotice } from "../_components/page-notice";
import {
  NEEDS_DELIVERABLE,
  StatusMenu,
  WAITING_FOR_REVIEWER,
} from "../_components/status-menu";
import { useAction } from "../people/use-action";
import { setTaskStatus } from "../tasks/[id]/actions";

type Status = { id: string; name: string; category: StatusChoice["category"] };

export function RowStatus({
  screen,
  taskKey,
  version,
  status,
  hasDeliverable,
  waitingForReviewer,
  choices,
}: {
  screen: string;
  taskKey: string;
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
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { busy, run } = useAction();
  const notify = usePageNotice();
  const current = saved?.version === version ? saved.status : status;

  function change(statusId: string) {
    const choice = choices.find((one) => one.id === statusId);
    if (!choice) return;
    setFailed(null);
    void run(
      () => setTaskStatus(screen, taskKey, statusId, version),
      (result) => {
        if (result.status === "ok") {
          setSaved({
            version,
            status: { id: choice.id, name: result.name, category: choice.category },
          });
          notify({ tone: "info", title: `${taskKey} is now ${result.name}.` });
          setJust(true);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setJust(false), 2500);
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
      () => setFailed(statusId),
    );
  }

  return (
    <div
      className={just ? "rowstatus just" : "rowstatus"}
      data-busy={busy ? "true" : undefined}
    >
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
