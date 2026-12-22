// The `storage.sweep` job (E02 S108): once a day, for the whole installation,
// deletes stored files that no row points at (an upload that was interrupted, a
// transaction that rolled back, a delete that failed). It lives with the job
// runner because it must see the rows of every workspace, so it uses the
// unscoped client. No Next.js imports.
import type { PrismaClient } from "../../generated/prisma/client";
import {
  MAX_ALL_ORPHANS,
  ORPHAN_FILE_AGE_HOURS,
  STORAGE_SWEEP_JOB,
} from "../../lib/storage-sweep";
import { defaultDbClient } from "../db";
import { codedError, logFailure } from "../log";
import { defaultStorage, type FileStorage } from "../storage";
import { enqueueJobs, type JobHandler } from "./index";

type KeyReader = (
  db: PrismaClient,
  keys: string[],
) => Promise<{ storageKey: string | null }[]>;

/**
 * Every column that holds a storage key, as "Model.field", with how to find
 * which of `keys` it holds. A column missing here would have its files deleted:
 * tests/unit/storage-sweep.test.ts compares this with prisma/schema.prisma.
 */
export const STORAGE_KEY_READERS: Record<string, KeyReader> = {
  "Deliverable.storageKey": (db, keys) =>
    db.deliverable.findMany({
      where: { storageKey: { in: keys } },
      select: { storageKey: true },
    }),
  "WorkspaceExport.storageKey": (db, keys) =>
    db.workspaceExport.findMany({
      where: { storageKey: { in: keys } },
      select: { storageKey: true },
    }),
  "DataRequest.storageKey": (db, keys) =>
    db.dataRequest.findMany({
      where: { storageKey: { in: keys } },
      select: { storageKey: true },
    }),
};

/** Those of `keys` that no row holds. Throws if any lookup fails. */
async function unreferenced(keys: string[], db: PrismaClient): Promise<string[]> {
  const held = new Set<string | null>();
  for (const read of Object.values(STORAGE_KEY_READERS)) {
    for (const { storageKey } of await read(db, keys)) held.add(storageKey);
  }
  return keys.filter((key) => !held.has(key));
}

const BATCH = 500;

/**
 * Deletes the files older than the safe age that no row points at; returns how
 * many. Everything is looked up before the first delete, so a lookup that fails
 * deletes nothing, and each file is looked up once more right before it goes.
 * If this database knows none of many old files, it is most likely the wrong or
 * an emptied one: then nothing is deleted either, and the log says so each day.
 */
export async function sweepOrphanFiles(
  now: Date,
  db: PrismaClient,
  storage: FileStorage,
): Promise<number> {
  const before = new Date(now.getTime() - ORPHAN_FILE_AGE_HOURS * 60 * 60 * 1000);
  const orphans: string[] = [];
  let old = 0;
  let batch: string[] = [];
  for await (const { key, modifiedAt } of storage.list()) {
    if (!(modifiedAt < before)) continue;
    old += 1;
    batch.push(key);
    if (batch.length < BATCH) continue;
    orphans.push(...(await unreferenced(batch, db)));
    batch = [];
  }
  if (batch.length > 0) orphans.push(...(await unreferenced(batch, db)));

  if (orphans.length === old && old > MAX_ALL_ORPHANS) {
    logFailure("storage-sweep-stopped", codedError("NO_FILE_KNOWN", "Is this the right database?"));
    return 0;
  }

  let deleted = 0;
  for (const key of orphans) {
    if ((await unreferenced([key], db)).length === 0) continue;
    try {
      await storage.delete(key);
      deleted += 1;
    } catch (error) {
      // One stuck file must not keep the rest; tomorrow's run tries it again.
      logFailure("orphan-delete-failed", error);
    }
  }
  return deleted;
}

export const storageSweepHandler: JobHandler = async (_job, { now, db }) => {
  // Never ahead of the real time: under the e2e test clock a run may be in 2030,
  // when every file would look old.
  await sweepOrphanFiles(
    new Date(Math.min(now.getTime(), Date.now())),
    db,
    defaultStorage(),
  );
};

/** Makes sure the day's job exists. Idempotent; returns how many were made. */
export function seedStorageSweep(
  now: Date,
  db: PrismaClient = defaultDbClient(),
): Promise<number> {
  const day = now.toISOString().slice(0, 10);
  return enqueueJobs(
    [{ kind: STORAGE_SWEEP_JOB, dedupeKey: `storage-sweep:${day}`, runAt: now }],
    db,
  );
}
