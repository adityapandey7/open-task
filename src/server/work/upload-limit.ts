// How many files a person has uploaded lately (E02 S108), counted from what the
// uploads left behind: the History entry of each task file (which stays when the
// version is removed) and the batch of each import. No Next.js imports.
import { UPLOAD_WINDOW_MS, UPLOADS_PER_HOUR } from "../../lib/upload-limit";
import type { ScopedData } from "../data";
import { codedError, logFailure } from "../log";
import type { WorkActor } from "./actor";

/** The routes' existing answer for "it did not work, try again". */
export const LIMITED = { status: "failed" } as const;

/** Whether this person has used up the hour's uploads. Safe inside a transaction. */
export async function overUploadLimit(
  actor: WorkActor,
  data: Pick<ScopedData, "deliverables" | "imports">,
  now: Date = new Date(),
): Promise<boolean> {
  const since = new Date(now.getTime() - UPLOAD_WINDOW_MS);
  const files = await data.deliverables.uploadsBy(actor.membershipId, since);
  const imports = await data.imports.batchesBy(actor.membershipId, since);
  if (files + imports < UPLOADS_PER_HOUR) return false;
  logFailure("upload-limited", codedError("UPLOADS_PER_HOUR", "Over the limit."));
  return true;
}
