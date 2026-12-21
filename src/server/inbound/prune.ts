// The `inbound.prune` job (E10 S81): deletes a workspace's unmatched and
// rejected message metadata after 30 days. Matched messages are never touched
// here (they go with their task). Safe to run any number of times.
import { INBOUND_PRUNE_DAYS } from "../../lib/inbound";
import { forWorkspace } from "../data";
import type { JobHandler } from "../jobs";

export const inboundPruneHandler: JobHandler = async (job, { now, db }) => {
  // A job without a workspace can never succeed: finish it rather than retry it.
  if (!job.workspaceId) return;
  const before = new Date(now.getTime() - INBOUND_PRUNE_DAYS * 24 * 60 * 60 * 1000);
  await forWorkspace({ workspaceId: job.workspaceId }, db).inboundMessages.prune(before);
};
