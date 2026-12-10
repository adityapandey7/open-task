"use server";

// As for clients: each action reads the actor itself, the work functions check
// what they may do and everything the browser sends, and `screen` is the
// membership the page was rendered for.
import { refresh } from "next/cache";
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import * as quickAdd from "@/server/work/quick-add";
import * as split from "@/server/work/split";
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

/** Another page or order of the list. Reads only. */
export async function loadTasks(screen: unknown, query: unknown) {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" } as const;
  try {
    const list = await tasks.listTasks(
      actor,
      Object(query) as { page?: unknown; order?: unknown },
    );
    // No list at all for this role any more: the reloaded page will say so.
    if (!list) return { status: "stale" } as const;
    return { status: "ok", list } as const;
  } catch (error) {
    logFailure("task-action-failed", error);
    return { status: "failed" } as const;
  }
}
