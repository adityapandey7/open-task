"use server";

// The picker's one write. The action reads the actor itself, applyTemplate
// checks template.apply (and the database again), and `screen` is the membership
// the page was rendered for.
import { refresh } from "next/cache";
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import { offeredTemplates } from "@/server/template-registry";
import { applyTemplate, type ApplyOutcome } from "@/server/work/templates";

type Stopped = { status: "stale" } | { status: "failed" };

export async function applyPickedTemplate(
  screen: unknown,
  templateId: unknown,
  clientName: unknown,
): Promise<ApplyOutcome | Stopped> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    const result = await applyTemplate(
      actor,
      templateId,
      { clientName },
      undefined,
      { registry: await offeredTemplates() },
    );
    // The bell and the Settings rows may have changed.
    if (result.status === "ok") refresh();
    return result;
  } catch (error) {
    logFailure("template-apply-failed", error);
    return { status: "failed" };
  }
}
