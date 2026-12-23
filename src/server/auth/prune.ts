// The handler of the `auth.prune` job (E01 S103). It is here because only auth
// may use identity; src/server/jobs/auth-prune.ts seeds the job. No Next.js imports.
import { LINK_KEEP_DAYS } from "../../lib/auth-prune";
import { pruneAccountEmails } from "../email";
import { pruneAuthRecords } from "../identity";
import type { JobHandler } from "../jobs";

const DAY_MS = 24 * 60 * 60 * 1000;

export const authPruneHandler: JobHandler = async (_job, { now, db }) => {
  // Never ahead of the real time: under the e2e test clock a run may be in 2030,
  // and these rows are shared by everyone who is signed in.
  const until = Math.min(now.getTime(), Date.now());
  await pruneAuthRecords(new Date(until), db);
  await pruneAccountEmails(new Date(until - LINK_KEEP_DAYS * DAY_MS), { db });
};
