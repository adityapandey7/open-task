// Quick add (S29): typed text read into task fields, with what the preview needs.
// Reads only; the task is created by createTask, which checks everything again.
// No Next.js imports.
import { parseQuickAdd, type QuickAddResult } from "../../lib/quick-add";
import { localToday } from "../../lib/work-day";
import type { Db, WorkActor } from "./actor";
import { getTaskForm, type TaskFormOptions } from "./tasks";

export type QuickAddPreview =
  /** Guests and Clients: no quick add at all. */
  | { status: "denied" }
  /** A Manager assigned to no client has nothing they may choose. */
  | { status: "no-clients" }
  | {
      status: "ok";
      parsed: QuickAddResult;
      options: Pick<
        TaskFormOptions,
        | "clients"
        | "owners"
        | "defaultStatusId"
        | "clientRequired"
        | "ownerFixed"
      >;
    };

/**
 * The text read as task fields. Only clients this actor may create tasks for
 * are offered to the parser, the same list as the New task form, so the text
 * can never name one they cannot use.
 */
export async function previewQuickAdd(
  actor: WorkActor,
  text: unknown,
  now: Date,
  db?: Db,
): Promise<QuickAddPreview> {
  const form = await getTaskForm(actor, db);
  if (form.status !== "ok") return form;
  if (typeof text !== "string") throw new TypeError("Not text.");
  const { clients, owners, defaultStatusId, clientRequired, ownerFixed } = form;
  return {
    status: "ok",
    parsed: parseQuickAdd(text, { today: localToday(now), clients }),
    options: { clients, owners, defaultStatusId, clientRequired, ownerFixed },
  };
}
