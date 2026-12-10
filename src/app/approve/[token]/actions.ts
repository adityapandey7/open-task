"use server";

// What the no-login approval page asks of the server (S44). Opening the page
// decides nothing: only these calls do, and each one is checked against the
// link again. No session and no cookie are used or made; the token is the only
// thing that names who is acting.
import { logFailure } from "@/server/log";
import {
  decideLinkedApproval,
  getLinkedApproval,
  postLinkedComment,
} from "@/server/portal/link";

/** Approve or request changes; `input` is { decision, note }. */
export async function decideByLink(
  token: unknown,
  approvalId: unknown,
  input: unknown,
) {
  try {
    const outcome = await decideLinkedApproval(token, approvalId, input);
    if (outcome.status === "ok" || outcome.status === "decided") {
      // What the page now shows: who decided, when, and how.
      return { ...outcome, approval: await getLinkedApproval(token) };
    }
    return outcome;
  } catch (error) {
    logFailure("approval-link-decide-failed", error);
    return { status: "failed" } as const;
  }
}

export async function commentByLink(token: unknown, input: unknown) {
  try {
    return await postLinkedComment(token, input);
  } catch (error) {
    logFailure("approval-link-comment-failed", error);
    return { status: "failed" } as const;
  }
}
