// Matching an inbound email to an existing task (E10 S83). Pure: no I/O. The
// caller loads the candidates and says whether the sender may reach each one;
// nothing here reads message text, and there is no content guessing (no AI).
import { taskNumber } from "./task";

/**
 * The number of the task a subject names as `[#T-245]` (what our own mail puts
 * in front of its subjects) or a bare `#T-245`. The first one wins. Not a
 * lookup: the number may belong to no task, or to another workspace's.
 */
export function extractTaskRef(subject: string): number | null {
  const found = /(?:^|[\s[(])#(T-[0-9]+)(?![0-9A-Za-z-])/i.exec(subject);
  return found ? taskNumber(found[1].toUpperCase()) : null;
}

/**
 * The message ids a `References` or `In-Reply-To` value names, newest first
 * (the last one in `References` is the message replied to). Ids with and
 * without their angle brackets are both listed, as providers differ.
 */
export function threadIds(threadRef: string | null): string[] {
  if (!threadRef) return [];
  const bracketed = threadRef.match(/<[^<>\s]+>/g) ?? [];
  const newestFirst =
    bracketed.length > 0
      ? bracketed.reverse().flatMap((id) => [id, id.slice(1, -1)])
      : threadRef.split(/\s+/).filter((part) => part !== "").reverse();
  return [...new Set(newestFirst)].slice(0, 40);
}

/** A task that was found by number or by thread, in the sender's own workspace. */
export interface MatchCandidate {
  taskId: string;
  /** False when the sender may not see or reach the task. */
  reachable: boolean;
}

export type MatchVia = "subject" | "thread";

export type MatchResult =
  | { kind: "task"; taskId: string; via: MatchVia }
  | {
      kind: "none";
      /** Stored as the reason of the unhandled message. */
      reason: "no_match";
      /**
       * Only a hint for a new task: the client the sender stands for. It never
       * makes the message update anything.
       */
      suggestedClientId: string | null;
    };

/**
 * Order: the task ID in the subject, then the thread, then (a hint only) the
 * client the sender is mapped to. A candidate the sender cannot reach is
 * skipped as if it were not there, so a refusal reveals nothing. A sender
 * mapped only to a client is never `reachable` (the caller decides that), so
 * such a sender never updates an existing task.
 */
export function resolveMatch(input: {
  bySubject: MatchCandidate | null;
  byThread: MatchCandidate | null;
  senderClientId: string | null;
}): MatchResult {
  if (input.bySubject?.reachable) {
    return { kind: "task", taskId: input.bySubject.taskId, via: "subject" };
  }
  if (input.byThread?.reachable) {
    return { kind: "task", taskId: input.byThread.taskId, via: "thread" };
  }
  return { kind: "none", reason: "no_match", suggestedClientId: input.senderClientId };
}
