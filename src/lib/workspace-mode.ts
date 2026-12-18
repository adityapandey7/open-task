// Simple and Advanced mode (E08 S67). Pure: no I/O, no framework.
//
// The mode only changes what is shown. Custom field screens (S68, S69) ask
// `advancedModeOn` before they draw anything, and a Client never sees the mode.

export type WorkspaceMode = "simple" | "advanced";

/** The part of a workspace the mode reads. */
export interface ModeSource {
  advancedMode: boolean;
}

export const advancedModeOn = (workspace: ModeSource): boolean =>
  workspace.advancedMode === true;

export const modeOf = (workspace: ModeSource): WorkspaceMode =>
  advancedModeOn(workspace) ? "advanced" : "simple";

export const MODE_LABELS: Record<WorkspaceMode, string> = {
  simple: "Simple",
  advanced: "Advanced",
};

/**
 * What switching back to Simple hides but keeps. Every count is 0 until S68
 * (definitions) and S69 (values, saved views) store anything; the dialog then
 * says it in full.
 */
export interface KeptData {
  fields: number;
  values: number;
  tasks: number;
  /** Saved views that hold a custom field filter. */
  views: number;
}

export const NO_DATA: KeptData = { fields: 0, values: 0, tasks: 0, views: 0 };

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** "Your 4 field definitions and 138 values on 57 tasks stay saved." */
export function keptSentence(data: KeptData): string {
  if (data.fields === 0) {
    return "Nothing is deleted. Turn Advanced back on at any time.";
  }
  return `Your ${plural(data.fields, "field definition")} and ${plural(
    data.values,
    "value",
  )} on ${plural(data.tasks, "task")} stay saved. Turn Advanced back on and they all reappear.`;
}

/** The sentence of the confirm and the page about saved views, or null. */
export function viewsSentence(views: number): string | null {
  if (views === 0) return null;
  return `${plural(views, "saved view")} ${
    views === 1 ? "uses" : "use"
  } a custom field filter; ${views === 1 ? "it" : "they"} will ignore that filter and say so.`;
}
