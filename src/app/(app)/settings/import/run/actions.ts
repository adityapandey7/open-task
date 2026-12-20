"use server";

// Step 3's calls. Each reads the actor itself (a lost session is answered, not
// redirected, so the page can say so), and `screen` is the membership the page
// was rendered for. The server functions check the role and the batch again.
import { getActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import {
  openImportRun,
  readImportProgress,
  resumeImport,
  startImport,
  type ProgressRead,
  type ResumeOutcome,
  type RunRead,
  type StartOutcome,
} from "@/server/work/import-run";

type Stopped =
  | { status: "signed-out" }
  | { status: "stale-screen" }
  | { status: "failed" };

async function who(screen: unknown) {
  const actor = await getActor();
  if (!actor) return { stopped: { status: "signed-out" } as Stopped };
  if (actor.role === "CLIENT" || screen !== actor.membershipId) {
    return { stopped: { status: "stale-screen" } as Stopped };
  }
  return { actor };
}

export async function startRun(
  screen: unknown,
  batchId: unknown,
): Promise<StartOutcome | Stopped> {
  const asked = await who(screen);
  if (!asked.actor) return asked.stopped;
  try {
    return await startImport(asked.actor, batchId);
  } catch (error) {
    logFailure("import-start-failed", error);
    return { status: "failed" };
  }
}

export async function resumeRun(
  screen: unknown,
  batchId: unknown,
): Promise<ResumeOutcome | Stopped> {
  const asked = await who(screen);
  if (!asked.actor) return asked.stopped;
  try {
    return await resumeImport(asked.actor, batchId);
  } catch (error) {
    logFailure("import-resume-failed", error);
    return { status: "failed" };
  }
}

export async function pollRun(
  screen: unknown,
  batchId: unknown,
): Promise<ProgressRead | Stopped> {
  const asked = await who(screen);
  if (!asked.actor) return asked.stopped;
  try {
    return await readImportProgress(asked.actor, batchId);
  } catch (error) {
    logFailure("import-progress-failed", error);
    return { status: "failed" };
  }
}

export async function readRun(
  screen: unknown,
  batchId: unknown,
): Promise<RunRead | Stopped> {
  const asked = await who(screen);
  if (!asked.actor) return asked.stopped;
  try {
    return await openImportRun(asked.actor, batchId);
  } catch (error) {
    logFailure("import-read-failed", error);
    return { status: "failed" };
  }
}
