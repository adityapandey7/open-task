"use client";

// What "All clients" just created (S24 mockup).
import Link from "next/link";
import { useEffect } from "react";
import { taskCount } from "@/lib/status";
import type { SplitTask } from "@/server/work/split";

export function CreatedBanner({ tasks }: { tasks: SplitTask[] }) {
  // Said once: a reload or a shared address does not say it again.
  useEffect(() => {
    window.history.replaceState(null, "", window.location.pathname);
  }, []);
  return (
    <div className="alert alert-info" role="status">
      <strong>{taskCount(tasks.length)} created.</strong>
      <ul>
        {tasks.map((task) => (
          <li key={task.key}>
            <Link href={`/tasks/${task.key}`}>{task.key}</Link> {task.client}
          </li>
        ))}
      </ul>
    </div>
  );
}
