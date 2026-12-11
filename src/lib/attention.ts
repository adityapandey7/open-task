// What "needs attention" means on the dashboard (E06). One place for the
// thresholds. Elapsed time, not calendar days. Pure.

/** In a review status for longer than this. */
export const IN_REVIEW_HOURS = 72;
/** Not updated (Task.updatedAt; a comment does not count) for longer than this. */
export const NOT_UPDATED_DAYS = 7;
/** The attention panel shows this many, then "view all". */
export const ATTENTION_TOP = 5;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Tasks that entered review before this instant have been in review longer
 * than 72 hours. Exactly 72 hours is not yet "more than".
 */
export const inReviewBefore = (now: Date): Date =>
  new Date(now.getTime() - IN_REVIEW_HOURS * HOUR_MS);

/** Tasks last updated before this instant have not been updated for 7 days. */
export const notUpdatedBefore = (now: Date): Date =>
  new Date(now.getTime() - NOT_UPDATED_DAYS * DAY_MS);
