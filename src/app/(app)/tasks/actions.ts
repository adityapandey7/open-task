"use server";

// As for clients: each action reads the actor itself, the work functions check
// what they may do and everything the browser sends, and `screen` is the
// membership the page was rendered for.
import { refresh } from "next/cache";
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import * as calendar from "@/server/work/calendar";
import * as kanban from "@/server/work/kanban";
import * as quickAdd from "@/server/work/quick-add";
import * as split from "@/server/work/split";
import { filteredTasks } from "@/server/work/task-query";
import * as tasks from "@/server/work/tasks";

export async function createForAllClients(
  screen: unknown,
  input: unknown,
  clientIds: unknown,
  requestId: unknown,
) {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" } as const;
  try {
    const result = await split.createForAllClients(
      actor,
      input,
      clientIds,
      requestId,
    );
    // A refusal stays on screen to be read.
    if (result.status === "ok" || result.status === "changed") refresh();
    return result;
  } catch (error) {
    logFailure("task-action-failed", error);
    return { status: "failed" } as const;
  }
}

export async function createTask(screen: unknown, input: unknown) {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" } as const;
  try {
    const result = await tasks.createTask(actor, input);
    if (result.status === "ok") refresh();
    return result;
  } catch (error) {
    logFailure("task-action-failed", error);
    return { status: "failed" } as const;
  }
}

/** Quick add's preview (S29). Reads only; creating goes through createTask. */
export async function previewQuickAdd(screen: unknown, text: unknown) {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" } as const;
  try {
    return await quickAdd.previewQuickAdd(actor, text, new Date());
  } catch (error) {
    logFailure("task-action-failed", error);
    return { status: "failed" } as const;
  }
}

export async function updateTask(
  screen: unknown,
  key: unknown,
  version: unknown,
  input: unknown,
) {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" } as const;
  try {
    const result = await tasks.updateTask(actor, key, version, input);
    if (result.status === "ok") refresh();
    return result;
  } catch (error) {
    logFailure("task-action-failed", error);
    return { status: "failed" } as const;
  }
}

const searchOf = (search: unknown) =>
  new URLSearchParams(typeof search === "string" ? search.slice(0, 4000) : "");

/**
 * A card moved on the Kanban board (S55): the same status change as the task
 * page's, so the role table, the review rule, the deliverable rule and the
 * version check all apply. The board updates itself from the answer; it asks
 * for a refresh itself when the task changed meanwhile.
 */
export async function moveCard(
  screen: unknown,
  key: unknown,
  statusId: unknown,
  version: unknown,
) {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" } as const;
  try {
    // No confirm step on the board: a parent with open subtasks is refused.
    return await kanban.moveCard(actor, key, statusId, version);
  } catch (error) {
    logFailure("task-action-failed", error);
    return { status: "failed" } as const;
  }
}

/** "Show 50 more" of one Kanban column, for the address's query string. Reads only. */
export async function loadColumn(
  screen: unknown,
  search: unknown,
  statusId: unknown,
  skip: unknown,
) {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" } as const;
  try {
    return await kanban.kanbanColumn(
      actor,
      searchOf(search),
      statusId,
      skip,
      new Date(),
    );
  } catch (error) {
    logFailure("task-action-failed", error);
    return { status: "failed" } as const;
  }
}

/**
 * Everything due on one day of the Calendar (S56), for the address's query
 * string: the "+N more" popover and the phone's day list. Reads only.
 */
export async function loadCalendarDay(
  screen: unknown,
  search: unknown,
  day: unknown,
) {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" } as const;
  try {
    return await calendar.calendarDay(actor, searchOf(search), day, new Date());
  } catch (error) {
    logFailure("task-action-failed", error);
    return { status: "failed" } as const;
  }
}

/**
 * Another page or order of the list, for the address's query string (filters
 * included, read by the same parser as the page). Reads only.
 */
export async function loadTasks(screen: unknown, search: unknown) {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" } as const;
  try {
    const found = await filteredTasks(
      actor,
      new URLSearchParams(typeof search === "string" ? search.slice(0, 4000) : ""),
      new Date(),
    );
    // No list at all for this role any more: the reloaded page will say so.
    if (!found) return { status: "stale" } as const;
    // Headings that could not be counted: the list says so, not a page of rows.
    if (found.groupFailed) return { status: "failed" } as const;
    return { status: "ok", list: found.list } as const;
  } catch (error) {
    logFailure("task-action-failed", error);
    return { status: "failed" } as const;
  }
}
