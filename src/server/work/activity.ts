// The activity log (S14): who changed what, when and from where. Call it with
// the transaction that makes the change, so that neither happens without the
// other. Entries are only ever added. No Next.js imports.
import type { ChangeSource, ScopedData } from "../data";

export interface Change {
  field: string;
  oldValue: string | null;
  newValue: string | null;
}

export type Fields = Record<string, string | null>;

/** The fields of `after` that differ from `before`, in the order of `after`. */
export function changesBetween(before: Fields, after: Fields): Change[] {
  return Object.entries(after).flatMap(([field, newValue]) => {
    const oldValue = Object.hasOwn(before, field) ? before[field] : null;
    return oldValue === newValue ? [] : [{ field, oldValue, newValue }];
  });
}

export interface Origin {
  /** The membership that made the change. */
  actorId: string;
  source: ChangeSource;
  /** The inbound message the change was made from (E10 S85). */
  sourceMessageId?: string;
}

export interface Entity {
  entityType: "task";
  entityId: string;
}

/** Writes one entry per change; nothing if nothing changed. */
export async function recordChanges(
  data: Pick<ScopedData, "activity">,
  { actorId, source, sourceMessageId }: Origin,
  { entityType, entityId }: Entity,
  changes: Change[],
): Promise<void> {
  if (changes.length === 0) return;
  await data.activity.append(
    changes.map(({ field, oldValue, newValue }) => ({
      entityType,
      entityId,
      actorId,
      source,
      field,
      oldValue,
      newValue,
      ...(sourceMessageId ? { sourceMessageId } : {}),
    })),
  );
}
