// Runs the jobs that are due. Called by a scheduler (see README), never by a
// browser: it needs `Authorization: Bearer $CRON_SECRET`.
import { seedAuthPrune } from "@/server/jobs/auth-prune";
import { jobHandlers } from "@/server/jobs/handlers";
import { isCronAuthorized } from "@/server/jobs/cron-auth";
import { runDueJobs } from "@/server/jobs";
import { seedNotifyTicks } from "@/server/jobs/notify-tick";
import { seedStorageSweep } from "@/server/jobs/storage-sweep";
import { requestNow, requestScope } from "@/server/jobs/test-clock";
import { seedWorkspaceDeletions } from "@/server/jobs/workspace-deletion";
import { logFailure } from "@/server/log";

export async function POST(request: Request) {
  if (!isCronAuthorized(request.headers.get("authorization"))) {
    return Response.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
    );
  }
  const now = requestNow(request.headers);
  await seedStorageSweep(now).catch(() => undefined);
  // The every-minute call keeps each workspace's notification tick going.
  // A failure here must not stop the due jobs from running.
  await seedNotifyTicks(now).catch(() => undefined);
  await seedAuthPrune(now).catch(() => undefined);
  await seedWorkspaceDeletions(now).catch((error) =>
    logFailure("workspace-deletions-not-seeded", error),
  );
  const summary = await runDueJobs({
    now,
    handlers: jobHandlers(),
    dedupePrefix: requestScope(request.headers),
  });
  return Response.json(summary);
}
