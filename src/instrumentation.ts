// Runs once when the server starts. The development job loop is off unless
// JOBS_POLL_MS is set; production triggers POST /api/jobs/run instead.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { pollInterval, startJobPolling } = await import("./server/jobs/poll");
  const ms = pollInterval(process.env.JOBS_POLL_MS);
  if (ms !== null) startJobPolling(ms);
}
