"use server";

// Step 2's two calls. Each reads the actor itself (a lost session is answered,
// not redirected, so the page can say so and keep the person's choices), and
// `screen` is the membership the page was rendered for. The server functions
// check the role and the batch again.
import { getActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import {
  previewImport,
  saveImportMapping,
  type PreviewRead,
  type SaveOutcome,
} from "@/server/work/import-mapping";

type Stopped =
  | { status: "signed-out" }
  | { status: "stale-screen" }
  | { status: "failed" };

export async function previewMapping(
  screen: unknown,
  batchId: unknown,
  input: unknown,
  query: unknown,
): Promise<PreviewRead | Stopped> {
  const actor = await getActor();
  if (!actor) return { status: "signed-out" };
  if (actor.role === "CLIENT" || screen !== actor.membershipId) {
    return { status: "stale-screen" };
  }
  try {
    return await previewImport(actor, batchId, input, query);
  } catch (error) {
    logFailure("import-preview-failed", error);
    return { status: "failed" };
  }
}

export async function saveMapping(
  screen: unknown,
  batchId: unknown,
  input: unknown,
): Promise<SaveOutcome | Stopped> {
  const actor = await getActor();
  if (!actor) return { status: "signed-out" };
  if (actor.role === "CLIENT" || screen !== actor.membershipId) {
    return { status: "stale-screen" };
  }
  try {
    return await saveImportMapping(actor, batchId, input);
  } catch (error) {
    logFailure("import-save-failed", error);
    return { status: "failed" };
  }
}
