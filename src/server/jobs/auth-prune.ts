// Seeds the `auth.prune` job (E01 S103): once a day, for the whole installation,
// so it names no workspace. The every-minute scheduler call does it, like the
// ticks. The handler is src/server/auth/prune.ts.
import type { PrismaClient } from "../../generated/prisma/client";
import { AUTH_PRUNE_JOB } from "../../lib/auth-prune";
import { defaultDbClient } from "../db";
import { enqueueJobs } from "./index";

/** Makes sure the day's job exists. Idempotent; returns how many were made. */
export function seedAuthPrune(now: Date, db: PrismaClient = defaultDbClient()): Promise<number> {
  const day = now.toISOString().slice(0, 10);
  return enqueueJobs([{ kind: AUTH_PRUNE_JOB, dedupeKey: `auth-prune:${day}`, runAt: now }], db);
}
