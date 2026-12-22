// The daily clean-up of stored files that nothing points at (E02 S108).
export const STORAGE_SWEEP_JOB = "storage.sweep";

/**
 * How old an unreferenced file must be before it is deleted. A file is written
 * before its row is, so a young one may still be on its way to being attached.
 */
export const ORPHAN_FILE_AGE_HOURS = 24;

/**
 * If there are more old files than this and the database points at none of them,
 * the sweep deletes nothing: it is probably looking at the wrong database.
 */
export const MAX_ALL_ORPHANS = 20;
