// Comments and mentions (S19). What someone may not read is left out of the
// query itself, so it never reaches a payload. No Next.js imports.
import { moment } from "../../lib/dates";
import {
  checkComment,
  COMMENTS_SHOWN,
  MENTIONS_MAX,
} from "../../lib/task-activity";
import { taskNumber } from "../../lib/task";
import {
  forWorkspace,
  NotFoundError,
  type CommentRecord,
  type ScopedData,
  type Visibility,
} from "../data";
import { notifyMentioned } from "../notify/events";
import { can, type Facts, type Role } from "../policy/permissions";
import { recordChanges, type Origin } from "./activity";
import type { Db, WorkActor } from "./actor";
import { findVisibleTask, holdVisibleTask } from "./tasks";

/** Whether someone with these facts about a task may read such a comment. */
export const maySee = (
  person: { role: Role },
  facts: Facts,
  visibility: Visibility,
) =>
  can(person, "task.view", facts) &&
  (visibility === "SHARED" || can(person, "comment.viewInternal", facts));

export interface CommentView {
  id: string;
  author: string;
  authorDeactivated: boolean;
  /** "10 Dec 2026, 09:12 UTC" */
  at: string;
  visibility: Visibility;
  body: string;
  /** Written by a client user from a no-login approval link (S44). */
  viaLink: boolean;
  /** Names to highlight in the body. */
  mentions: string[];
}

export interface CommentPage {
  /** Oldest first. */
  comments: CommentView[];
  /** All that this actor may read. */
  total: number;
  /** How many are older than the first one here. */
  earlier: number;
}

const named = (person: { name: string | null; email: string }) =>
  person.name ?? person.email;

const view = (comment: CommentRecord): CommentView => ({
  id: comment.id,
  author: named(comment.author),
  authorDeactivated: comment.author.deactivatedAt !== null,
  at: moment(comment.createdAt),
  visibility: comment.visibility,
  body: comment.body,
  viaLink: comment.viaLink,
  mentions: comment.mentions.map(named),
});

/**
 * The newest comments, or those before `beforeId`. Null alike for a task the
 * actor may not see.
 */
export async function getComments(
  actor: WorkActor,
  key: unknown,
  beforeId?: unknown,
  db?: Db,
): Promise<CommentPage | null> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found) return null;
  const { task, facts } = found;
  const sharedOnly = !can(actor, "comment.viewInternal", facts);
  const before = typeof beforeId === "string" ? beforeId : undefined;
  const filter = { sharedOnly, beforeId: before };
  try {
    const [rows, older, total] = await Promise.all([
      data.comments.latest(task.id, filter, COMMENTS_SHOWN),
      data.comments.count(task.id, filter),
      data.comments.count(task.id, { sharedOnly }),
    ]);
    return {
      comments: rows.reverse().map(view),
      total,
      earlier: Math.max(0, older - rows.length),
    };
  } catch (error) {
    // A cursor naming nothing the actor may read.
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

export type PostOutcome =
  /** No such task for this actor (any more). */
  | { status: "denied" }
  /** They can see it but may not post. */
  | { status: "not-allowed" }
  | { status: "invalid"; error: string }
  /** Someone mentioned cannot see this comment. Nothing was posted. */
  | { status: "mention"; id: string }
  | { status: "ok"; comment: CommentView };

const SHARED_UNAVAILABLE = "Shared is not available: this task is Internal.";

/**
 * Writes a checked comment and its activity entry inside the caller's
 * transaction, so that whatever else the caller changes and the comment happen
 * together or not at all. The caller has checked the actor, the body and the
 * mentions. Who posted and what kind is logged; the text is not repeated.
 */
export async function insertComment(
  tx: ScopedData,
  actor: WorkActor,
  taskId: string,
  comment: {
    body: string;
    visibility: Visibility;
    mentionIds: string[];
    /** Written from a no-login approval link (S44). */
    viaLink?: boolean;
  },
  /** Where it came from: the app, or an email reply (E10 S85). */
  origin: Pick<Origin, "source" | "sourceMessageId"> = { source: "APP" },
): Promise<string> {
  const { id } = await tx.comments.create({
    taskId,
    authorId: actor.membershipId,
    ...comment,
  });
  await recordChanges(
    tx,
    { actorId: actor.membershipId, ...origin },
    { entityType: "task", entityId: taskId },
    [{ field: "comment", oldValue: null, newValue: comment.visibility }],
  );
  // Only a mention tells anyone; a plain comment notifies nobody. The pipeline
  // leaves out the author, Clients, the deactivated and those who may not read it.
  if (comment.mentionIds.length > 0) {
    await notifyMentioned(tx, {
      taskId,
      commentId: id,
      actorId: actor.membershipId,
      mentionIds: comment.mentionIds,
      visibility: comment.visibility,
      body: comment.body,
    });
  }
  return id;
}

/** Posts a comment and its activity entry, all or nothing. */
export async function postComment(
  actor: WorkActor,
  key: unknown,
  input: unknown,
  db?: Db,
): Promise<PostOutcome> {
  const number = taskNumber(key);
  if (number === null) return { status: "denied" };
  const { body, visibility, mentions } = Object(input) as {
    body?: unknown;
    visibility?: unknown;
    mentions?: unknown;
  };
  const checked = checkComment(body);
  if (
    checked.status === "malformed" ||
    (visibility !== "INTERNAL" && visibility !== "SHARED") ||
    !Array.isArray(mentions) ||
    mentions.length > MENTIONS_MAX ||
    !mentions.every((id) => typeof id === "string")
  ) {
    throw new TypeError("Not a comment.");
  }

  const data = forWorkspace(actor, db);
  const posted = await data.transaction(async (tx) => {
    const held = await holdVisibleTask(actor, number, tx);
    if (!held) return { status: "denied" as const };
    const { task, facts, watcherIds } = held;
    if (!can(actor, "comment.post", facts)) {
      return { status: "not-allowed" as const };
    }
    if (checked.status === "invalid") return checked;
    // A comment cannot expose an Internal task.
    if (visibility === "SHARED" && task.visibility !== "SHARED") {
      return { status: "invalid" as const, error: SHARED_UNAVAILABLE };
    }
    const people = new Map(
      (await tx.members.people()).map((person) => [person.id, person]),
    );
    const mentionIds: string[] = [];
    for (const id of new Set(mentions as string[])) {
      const person = people.get(id);
      if (
        !person ||
        person.deactivatedAt !== null ||
        person.id === actor.membershipId ||
        !maySee(
          person,
          {
            inAssignedClient:
              task.clientId !== null &&
              (await tx.clients.holdManager(task.clientId, person.id)),
            isTaskOwner: task.ownerId === person.id,
            isWatcher: watcherIds.includes(person.id),
          },
          visibility,
        )
      ) {
        return { status: "mention" as const, id };
      }
      // Only those still named in the text.
      if (checked.value.includes(`@${named(person)}`)) mentionIds.push(id);
    }
    const id = await insertComment(tx, actor, task.id, {
      body: checked.value,
      visibility,
      mentionIds,
    });
    return { status: "posted" as const, id };
  });
  if (posted.status !== "posted") return posted;
  return { status: "ok", comment: view(await data.comments.get(posted.id)) };
}
