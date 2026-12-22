// E02 S108: stored files that nothing points at are deleted once a day; a file
// that any row holds, and a young one, never is. Files are in a temporary
// directory, the rows in this file's own database.
import { access, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import type { PrismaClient } from "../../src/generated/prisma/client";
import {
  MAX_ALL_ORPHANS,
  ORPHAN_FILE_AGE_HOURS,
  STORAGE_SWEEP_JOB,
} from "../../src/lib/storage-sweep";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { runDueJobs } from "../../src/server/jobs";
import { jobHandlers } from "../../src/server/jobs/handlers";
import {
  seedStorageSweep,
  STORAGE_KEY_READERS,
  sweepOrphanFiles,
} from "../../src/server/jobs/storage-sweep";
import { localStorage, newStorageKey, type FileStorage } from "../../src/server/storage";
import { createTask } from "../../src/server/work/tasks";
import { seedTwoWorkspaces } from "../support/isolation";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "opentask-sweep-"));
  vi.stubEnv("FILE_STORAGE", "local");
  vi.stubEnv("FILE_STORAGE_DIR", directory);
  await createMigratedDatabase(url, configured);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await db.$disconnect();
  await dropDatabase(url, configured);
  await rm(directory, { recursive: true, force: true });
});

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const SAFE = ORPHAN_FILE_AGE_HOURS * HOUR;

/** A stored file last written `age` ago. */
async function file(age: number, suffix = ""): Promise<string> {
  const key = newStorageKey();
  const path = join(directory, `${key}${suffix}`);
  await writeFile(path, "content");
  const time = new Date(Date.now() - age);
  await utimes(path, time, time);
  return key;
}
const exists = (name: string) =>
  access(join(directory, name)).then(
    () => true,
    () => false,
  );

const sweep = (storage: FileStorage = localStorage(directory), client: PrismaClient = db) =>
  sweepOrphanFiles(new Date(), client, storage);

/** For each column the sweep looks at, a row that holds `key`. */
const HOLDERS: Record<string, (key: string) => Promise<unknown>> = {
  async "Deliverable.storageKey"(key) {
    const { a } = await seedTwoWorkspaces(db);
    const actor = { ...a.ctx, membershipId: a.membershipId, role: "ADMIN" } as const;
    const client = await forWorkspace(actor, db).clients.create("Acme");
    const made = await createTask(
      actor,
      {
        title: "Banner set",
        description: "",
        clientId: client.id,
        projectId: "",
        ownerId: a.membershipId,
        statusId: "",
        priority: "MEDIUM",
        startDate: "",
        dueDate: "",
      },
      db,
    );
    if (made.status !== "ok") throw new Error(JSON.stringify(made));
    const task = await db.task.findFirstOrThrow({ where: a.ctx });
    await db.deliverable.create({
      data: {
        ...a.ctx,
        taskId: task.id,
        kind: "FILE",
        fileName: "a.pdf",
        size: 7,
        storageKey: key,
        addedById: a.membershipId,
      },
    });
  },
  async "WorkspaceExport.storageKey"(key) {
    const { a } = await seedTwoWorkspaces(db);
    await db.workspaceExport.create({
      data: {
        ...a.ctx,
        requestedById: a.membershipId,
        status: "READY",
        fileName: "export.zip",
        size: 7,
        fileCount: 0,
        tableCount: 1,
        recordCount: 1,
        storageKey: key,
        finishedAt: new Date(),
        expiresAt: new Date(Date.now() + HOUR),
      },
    });
  },
  async "DataRequest.storageKey"(key) {
    const { a } = await seedTwoWorkspaces(db);
    await db.dataRequest.create({
      data: {
        ...a.ctx,
        number: 1,
        kind: "ACCESS",
        status: "READY",
        requestedById: a.membershipId,
        subjectMembershipId: a.membershipId,
        subjectRole: "ADMIN",
        fileName: "access.zip",
        size: 7,
        tableCount: 1,
        recordCount: 1,
        storageKey: key,
        finishedAt: new Date(),
        expiresAt: new Date(Date.now() + HOUR),
      },
    });
  },
};

describe("sweeping", () => {
  it("deletes an old file nothing points at, whole or interrupted, and keeps a young one", async () => {
    const orphan = await file(SAFE + MINUTE);
    const interrupted = await file(SAFE + MINUTE, ".part");
    const young = await file(SAFE - MINUTE);
    const uploading = await file(0, ".part");
    await writeFile(join(directory, "notes.txt"), "not ours");
    await utimes(join(directory, "notes.txt"), new Date(0), new Date(0));

    expect(await sweep()).toBe(2);
    expect(await exists(orphan)).toBe(false);
    expect(await exists(`${interrupted}.part`)).toBe(false);
    expect(await exists(young)).toBe(true);
    expect(await exists(`${uploading}.part`)).toBe(true);
    expect(await exists("notes.txt")).toBe(true);
    expect(await sweep()).toBe(0);
  });

  it.each(Object.keys(STORAGE_KEY_READERS))("keeps a file that %s holds, however old", async (name) => {
    expect(HOLDERS, `${name} needs a row here`).toHaveProperty([name]);
    const held = await file(400 * 24 * HOUR);
    await HOLDERS[name](held);
    const orphan = await file(400 * 24 * HOUR);
    expect(await sweep()).toBe(1);
    expect(await exists(held)).toBe(true);
    expect(await exists(orphan)).toBe(false);
  });

  it("deletes nothing if any of the lookups fails", async () => {
    const orphan = await file(SAFE + MINUTE);
    for (const broken of ["deliverable", "workspaceExport", "dataRequest"]) {
      const client = new Proxy(db, {
        get: (target, name) =>
          name === broken
            ? { findMany: async () => Promise.reject(new Error("connection lost")) }
            : Reflect.get(target, name),
      });
      await expect(sweep(localStorage(directory), client), broken).rejects.toThrow("connection lost");
      expect(await exists(orphan), broken).toBe(true);
    }
    expect(await sweep()).toBe(1);
  });

  it("looks again right before deleting: a file that was attached meanwhile stays", async () => {
    const key = await file(SAFE + MINUTE);
    let lookups = 0;
    const client = new Proxy(db, {
      get: (target, name) =>
        name === "dataRequest"
          ? {
              findMany: async (args: Parameters<typeof db.dataRequest.findMany>[0]) => {
                const rows = await db.dataRequest.findMany(args);
                // The last lookup of the first round has answered: now it is attached.
                if (++lookups === 1) await HOLDERS["Deliverable.storageKey"](key);
                return rows;
              },
            }
          : Reflect.get(target, name),
    });
    expect(await sweep(localStorage(directory), client)).toBe(0);
    expect(lookups).toBe(2);
    expect(await exists(key)).toBe(true);
  });

  it("deletes nothing when the database knows none of many old files", async () => {
    const apart = await mkdtemp(join(tmpdir(), "opentask-sweep-wrong-"));
    const old = new Date(Date.now() - SAFE - MINUTE);
    const add = async () => {
      const key = newStorageKey();
      await writeFile(join(apart, key), "content");
      await utimes(join(apart, key), old, old);
      return key;
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const keys = [];
      for (let i = 0; i <= MAX_ALL_ORPHANS; i += 1) keys.push(await add());
      expect(await sweep(localStorage(apart))).toBe(0);
      expect(await readdir(apart)).toHaveLength(keys.length);
      expect(log.mock.calls).toEqual([["[auth] event=storage-sweep-stopped code=NO_FILE_KNOWN"]]);

      // One it does know shows that this is the right database.
      const held = await add();
      await HOLDERS["WorkspaceExport.storageKey"](held);
      expect(await sweep(localStorage(apart))).toBe(keys.length);
      expect(await readdir(apart)).toEqual([held]);
    } finally {
      log.mockRestore();
      await rm(apart, { recursive: true, force: true });
    }
  });

  it("goes on past a file that cannot be deleted, logging only a code", async () => {
    const stuck = await file(SAFE + MINUTE);
    const orphan = await file(SAFE + MINUTE);
    const real = localStorage(directory);
    const storage: FileStorage = {
      ...real,
      delete: async (key) => {
        if (key === stuck) throw Object.assign(new Error(`${directory} ${key}`), { code: "EPERM" });
        await real.delete(key);
      },
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await sweep(storage)).toBe(1);
      expect(log.mock.calls).toEqual([["[auth] event=orphan-delete-failed code=EPERM"]]);
    } finally {
      log.mockRestore();
    }
    expect(await exists(orphan)).toBe(false);
    expect(await sweep()).toBe(1);
    expect(await exists(stuck)).toBe(false);
  });
});

describe("the daily job", () => {
  it("runs once a day, and a clock set ahead does not make young files old", async () => {
    const orphan = await file(SAFE + MINUTE);
    const young = await file(SAFE - HOUR);
    const ahead = new Date("2031-05-01T03:00:00Z");
    expect(await seedStorageSweep(ahead, db)).toBe(1);
    expect(await seedStorageSweep(new Date("2031-05-01T21:00:00Z"), db)).toBe(0);
    expect(await runDueJobs({ now: ahead, handlers: jobHandlers(), db })).toMatchObject({
      done: 1,
      failed: 0,
      errors: [],
    });
    expect(await exists(orphan)).toBe(false);
    expect(await exists(young)).toBe(true);
    const job = await db.scheduledJob.findFirstOrThrow({ where: { kind: STORAGE_SWEEP_JOB } });
    expect(job).toMatchObject({ status: "DONE", workspaceId: null });
    expect(await seedStorageSweep(new Date("2031-05-02T03:00:00Z"), db)).toBe(1);
  });
});
