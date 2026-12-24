import { seedAuthPrune } from "./auth-prune";
import { runDueJobs } from "./index";
import { jobHandlers } from "./handlers";
import { seedNotifyTicks } from "./notify-tick";
import { seedStorageSweep } from "./storage-sweep";
import { seedWorkspaceDeletions } from "./workspace-deletion";

const shared = globalThis as { openTaskJobTimer?: ReturnType<typeof setInterval> };

/** Parses JOBS_POLL_MS: a whole number of at least 1000, else null (off). */
export function pollInterval(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const ms = Number(value);
  return ms >= 1000 ? ms : null;
}

/** Development loop: runs due jobs every `ms`, never overlapping itself. */
export function startJobPolling(ms: number) {
  if (shared.openTaskJobTimer) return;
  let running = false;
  shared.openTaskJobTimer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await seedNotifyTicks(new Date()).catch(() => undefined);
      await seedAuthPrune(new Date()).catch(() => undefined);
      await seedStorageSweep(new Date()).catch(() => undefined);
      await seedWorkspaceDeletions(new Date()).catch(() => undefined);
      await runDueJobs({ handlers: jobHandlers() });
    } finally {
      running = false;
    }
  }, ms);
  shared.openTaskJobTimer.unref();
}
