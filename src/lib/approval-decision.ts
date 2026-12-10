// How a decision on a client approval is checked and where it leads (S37).
// Pure: shared by the server, the portal page and the tests.
import { cleanDescription } from "./task";
import { COMMENT_MAX_LENGTH, type TextCheck } from "./task-activity";

/** What a person can decide. */
export type Decision = "approve" | "changes";

export const isDecision = (value: unknown): value is Decision =>
  value === "approve" || value === "changes";

/** The note is as long as a staff comment may be. */
export const NOTE_MAX_LENGTH = COMMENT_MAX_LENGTH;

const BLANK = /[\s​-‍⁠﻿]/g;
const count = (n: number) => n.toLocaleString("en-US");

export const NOTE_REQUIRED =
  "Tell the team what needs to change before you send this back.";

/**
 * A decision's note. With changes requested it is required; with an approval
 * it is optional and an empty or blank one is stored as no note (null).
 */
export function checkDecisionNote(
  decision: Decision,
  input: unknown,
): { status: "ok"; value: string | null } | { status: "invalid"; error: string } | { status: "malformed" } {
  if (input === undefined || input === null) {
    return decision === "changes"
      ? { status: "invalid", error: NOTE_REQUIRED }
      : { status: "ok", value: null };
  }
  if (typeof input !== "string") return { status: "malformed" };
  const value = cleanDescription(input);
  if (!value.isWellFormed()) return { status: "malformed" };
  if (value.replace(BLANK, "") === "") {
    return decision === "changes"
      ? { status: "invalid", error: NOTE_REQUIRED }
      : { status: "ok", value: null };
  }
  const long = [...value].length;
  if (long > NOTE_MAX_LENGTH) {
    return {
      status: "invalid",
      error: `Notes are ${count(NOTE_MAX_LENGTH)} characters or fewer (you have ${count(long)}). Shorten it to send.`,
    };
  }
  return { status: "ok", value };
}

/** The text of a comment box in the portal: the staff limit, in the portal's words. */
export function checkBoxComment(input: string): TextCheck {
  const value = cleanDescription(input);
  if (value.replace(BLANK, "") === "") {
    return { status: "invalid", error: "Write a comment first." };
  }
  const long = [...value].length;
  return long > COMMENT_MAX_LENGTH
    ? {
        status: "invalid",
        error: `Comments are ${count(COMMENT_MAX_LENGTH)} characters or fewer (you have ${count(long)}). Shorten it to post.`,
      }
    : { status: "ok", value };
}

export type RequestState = "PENDING" | "APPROVED" | "CHANGES_REQUESTED" | "SUPERSEDED";

/** What a decision on a request finds, in the order it is judged. */
export type Transition =
  | { to: "APPROVED" | "CHANGES_REQUESTED" }
  /** Someone already decided it. */
  | { refused: "decided" }
  /** A newer version took its place, or the team withdrew it. */
  | { refused: "superseded" }
  /** It is not the request that waits on the task now. */
  | { refused: "stale" };

/**
 * The state machine: only a request that is PENDING, and the one waiting on
 * the task, can be decided. Everything else is refused and changes nothing.
 */
export function transition(
  state: RequestState,
  decision: Decision,
  waitingHere: boolean,
): Transition {
  if (state === "APPROVED" || state === "CHANGES_REQUESTED") {
    return { refused: "decided" };
  }
  if (state === "SUPERSEDED") return { refused: "superseded" };
  if (!waitingHere) return { refused: "stale" };
  return { to: decision === "approve" ? "APPROVED" : "CHANGES_REQUESTED" };
}

/** A status as the post-approval choice and the move after a decision see it. */
export interface Target {
  id: string;
  category: string;
  role: string | null;
  position: number;
}

/**
 * Where an approval moves the task: the workspace's chosen status if it still
 * exists, else the first Completed-category one; null if there is none.
 */
export function postApprovalTarget<T extends Target>(
  statuses: readonly T[],
  chosenId: string | null,
): T | null {
  const chosen = statuses.find((status) => status.id === chosenId);
  if (chosen) return chosen;
  return (
    [...statuses]
      .sort((a, b) => a.position - b.position)
      .find((status) => status.category === "DONE") ?? null
  );
}

/** Where requested changes move the task: the status with the changes role. */
export const changesTarget = <T extends Target>(statuses: readonly T[]): T | null =>
  statuses.find((status) => status.role === "CHANGES") ?? null;
