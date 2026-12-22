// The handler of the `auth.prune` job (E01 S103). It is here because only auth
// may use identity; src/server/jobs/auth-prune.ts seeds the job. No Next.js imports.
import { pruneAuthRecords } from "../identity";
import type { JobHandler } from "../jobs";

export const authPruneHandler: JobHandler = async (_job, { now, db }) => {
  // Never ahead of the real time: under the e2e test clock a run may be in 2030,
  // and these rows are shared by everyone who is signed in.
  await pruneAuthRecords(new Date(Math.min(now.getTime(), Date.now())), db);
};
