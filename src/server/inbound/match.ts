// Finds the existing task an inbound email belongs to (E10 S83). No Next.js
// imports. It only reads: it never changes a task, and it never reads the
// message text. The order lives in `resolveMatch` (src/lib/email-match.ts).
//
// The sender must be allowed AND mapped to a person of this workspace who may
// see the task, by the same rule as the app (`findVisibleTask`). A sender
// mapped only to a client, or to a domain, has no person: nothing is reachable
// for them, so they never update an existing task. A task ID of another
// workspace is simply not found here (every lookup is scoped to the workspace).
import {
  extractTaskRef,
  resolveMatch,
  threadIds,
  type MatchCandidate,
  type MatchResult,
} from "../../lib/email-match";
import type { InboundMessage } from "../../lib/inbound";
import { taskKey } from "../../lib/task";
import type { AllowedSenderRecord, WorkspaceData } from "../data";
import type { WorkActor } from "../work/actor";
import { findVisibleTask, orNull } from "../work/tasks";

export type EmailMatch = MatchResult & {
  key?: string;
  /** The person the sender stands for, when a task was matched (E10 S85 acts as them). */
  actor?: WorkActor;
};

export async function matchEmail(
  data: WorkspaceData,
  workspaceId: string,
  message: Pick<InboundMessage, "subject" | "threadRef">,
  allowed: AllowedSenderRecord | undefined,
  /** The task a quoted notification Message-ID belongs to (E10 S85). */
  notificationThread?: (ids: string[]) => Promise<string | null>,
): Promise<EmailMatch> {
  const senderClientId = allowed?.client?.id ?? null;
  const actor = await actorOf(data, workspaceId, allowed);

  const reach = async (taskNumber: number): Promise<MatchCandidate | null> => {
    if (!actor) return null;
    const visible = await findVisibleTask(actor, taskKey(taskNumber), data);
    return visible ? { taskId: visible.task.id, reachable: true } : null;
  };

  const number = extractTaskRef(message.subject);
  const bySubject = number === null ? null : await reach(number);

  let byThread: MatchCandidate | null = null;
  if (!bySubject) {
    const ids = threadIds(message.threadRef);
    // Mail we sent first (a reply to a notification), then mail we received.
    const id =
      (notificationThread ? await notificationThread(ids) : null) ??
      (await data.inboundMessages.threadTask(ids));
    if (id && actor) {
      const row = await data.tasks.findById(id);
      byThread = row ? await reach(row.number) : null;
    }
  }

  const result = resolveMatch({ bySubject, byThread, senderClientId });
  if (result.kind !== "task") return result;
  const row = await data.tasks.findById(result.taskId);
  return { ...result, key: row ? taskKey(row.number) : undefined, actor: actor ?? undefined };
}

/** The person the allowed sender stands for, if they may act at all. */
async function actorOf(
  data: WorkspaceData,
  workspaceId: string,
  allowed: AllowedSenderRecord | undefined,
): Promise<WorkActor | null> {
  if (!allowed?.person) return null;
  const member = await orNull(data.members.get(allowed.person.id));
  if (!member || member.deactivatedAt !== null) return null;
  // A client user or a guest is never matched by email: the portal is their way in.
  if (member.role === "CLIENT" || member.role === "GUEST") return null;
  return { workspaceId, membershipId: member.id, role: member.role };
}
