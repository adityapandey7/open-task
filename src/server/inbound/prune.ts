// The `inbound.prune` job (E10 S81): deletes a workspace's unmatched and
// rejected message metadata after 30 days, and removes the text of replies matched
// to a task after the same time (E10 S85). The message that created a task (S82)
// is never touched here. Safe to run any number of times.
import { INBOUND_PRUNE_DAYS } from "../../lib/inbound";
import { forWorkspace } from "../data";
import type { JobHandler } from "../jobs";

export const inboundPruneHandler: JobHandler = async (job, { now, db }) => {
  // A job without a workspace can never succeed: finish it rather than retry it.
  if (!job.workspaceId) return;
  const before = new Date(now.getTime() - INBOUND_PRUNE_DAYS * 24 * 60 * 60 * 1000);
  const messages = forWorkspace({ workspaceId: job.workspaceId }, db).inboundMessages;
  await messages.prune(before);
  // A reply kept for a task (E10 S85) loses its text after the same 30 days; its
  // History entry stays and says the reply was removed.
  await messages.pruneText(before);
};
