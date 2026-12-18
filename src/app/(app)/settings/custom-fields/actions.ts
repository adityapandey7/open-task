"use server";

// As for statuses and the mode: each action reads the actor itself, the work
// function checks customfield.manage (and the database again), and `screen` is
// the membership the page was rendered for.
import { refresh } from "next/cache";
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import {
  archiveCustomField,
  createCustomField,
  moveCustomField,
  restoreCustomField,
  updateCustomField,
} from "@/server/work/custom-fields";

type Stopped = { status: "stale" } | { status: "failed" };

/** Runs one write; a throw is logged and reported as "failed". */
async function write<Result extends { status: string }>(
  screen: unknown,
  name: string,
  run: (actor: Awaited<ReturnType<typeof requireActor>>) => Promise<Result>,
): Promise<Result | Stopped> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    const result = await run(actor);
    if (result.status === "ok") refresh();
    return result;
  } catch (error) {
    logFailure(`custom-field-${name}-failed`, error);
    return { status: "failed" };
  }
}

export async function createField(
  screen: unknown,
  input: { name: unknown; type: unknown; options?: unknown; key?: unknown },
) {
  return write(screen, "create", (actor) => createCustomField(actor, input));
}

export async function updateField(
  screen: unknown,
  id: unknown,
  input: { name: unknown; options?: unknown },
) {
  return write(screen, "update", (actor) => updateCustomField(actor, id, input));
}

export async function moveField(
  screen: unknown,
  id: unknown,
  direction: unknown,
) {
  return write(screen, "move", (actor) => moveCustomField(actor, id, direction));
}

export async function archiveField(screen: unknown, id: unknown) {
  return write(screen, "archive", (actor) => archiveCustomField(actor, id));
}

export async function restoreField(screen: unknown, id: unknown) {
  return write(screen, "restore", (actor) => restoreCustomField(actor, id));
}
