// E11 S145 and S146: deleting a whole workspace, against a real database and a
// temporary file store. Who may ask and cancel, two Admins at once, one reminder,
// everything of the workspace gone and nothing else changed, a run that stops
// halfway, files that cannot be deleted, a workspace that a backup brings back.
import { randomBytes } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  DAY_MS,
  DELETE_WORKSPACE_JOB,
  DELETION_MAIL_JOB,
  deletionJobPrefix,
  deletionMailPrefix,
} from "../../src/lib/workspace-deletion";
import {
  cancelWorkspaceDeletion,
  createDeletionHandler,
  createDeletionMailHandler,
  planWorkspaceDeletion,
  readPlannedDeletion,
} from "../../src/server/auth/workspace-deletion";
import { MODEL_SCOPES } from "../../src/server/data/models";
import { createDbClient } from "../../src/server/db";
import {
  createWorkspaceWithAdmin,
  DELETION_ORDER,
  deleteWorkspaceRecords,
  findActiveActor,
  type Actor,
} from "../../src/server/identity";
import { runDueJobs, type JobHandlers } from "../../src/server/jobs";
import { notifyTickHandler } from "../../src/server/jobs/notify-tick";
import { seedWorkspaceDeletions } from "../../src/server/jobs/workspace-deletion";
import { localStorage, type FileStorage } from "../../src/server/storage";
import { fullWorkspace, type FullPerson, type FullWorkspace } from "../support/full-workspace";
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
  directory = await mkdtemp(join(tmpdir(), "opentask-deletion-"));
  await createMigratedDatabase(url, configured);
});
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
  await rm(directory, { recursive: true, force: true });
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = new Date("2026-12-24T05:00:00Z"); // 10:30 in India
const DUE = new Date("2027-01-07T05:00:00Z");
const after = (date: Date, ms: number) => new Date(date.getTime() + ms);
const REMINDER = after(DUE, -DAY_MS);

const storage = () => localStorage(directory);
const hex = (bytes = 8) => randomBytes(bytes).toString("hex");

async function withFiles(label: string): Promise<FullWorkspace> {
  const w = await fullWorkspace(db, label);
  for (const key of w.files) await writeFile(join(directory, key), "bytes");
  return w;
}

const actorOf = async (person: FullPerson): Promise<Actor> =>
  (await findActiveActor({ userId: person.userId }, db))!;

/** What the every-minute call does at `now`, for this workspace only. */
async function minute(w: FullWorkspace, now: Date, store: () => FileStorage = storage) {
  await seedWorkspaceDeletions(now, db);
  const handlers: JobHandlers = {
    [DELETE_WORKSPACE_JOB]: createDeletionHandler({ storage: store }),
    [DELETION_MAIL_JOB]: createDeletionMailHandler(),
  };
  const run = await runDueJobs({ now, handlers, db, dedupePrefix: deletionJobPrefix(w.workspaceId) });
  expect(run.errors).toEqual([]);
  await runDueJobs({ now, handlers, db, dedupePrefix: deletionMailPrefix(w.workspaceId) });
  return run;
}

const plan = async (w: FullWorkspace, now = START) =>
  planWorkspaceDeletion(await actorOf(w.admin), w.name, db, now);

async function deleteNow(w: FullWorkspace, store?: () => FileStorage) {
  expect((await plan(w)).status).toBe("planned");
  await minute(w, REMINDER);
  return minute(w, DUE, store);
}

const mails = (to: string) =>
  db.outboundEmail.findMany({
    where: { to, subject: { contains: "deleted" } },
    orderBy: { createdAt: "asc" },
    select: { subject: true, status: true, body: true, workspaceId: true },
  });
const rowOf = ({ workspaceId }: { workspaceId: string }) =>
  db.workspaceDeletion.findUnique({ where: { workspaceId } });
const exists = async ({ workspaceId }: { workspaceId: string }) =>
  (await db.workspace.count({ where: { id: workspaceId } })) === 1;
const filesOf = async (w: FullWorkspace) =>
  (await readdir(directory)).filter((name) => w.files.includes(name));

/** Every row of every table, as text. */
async function everything(): Promise<Record<string, string[]>> {
  const tables = await db.$queryRaw<{ name: string }[]>`
    SELECT tablename AS name FROM pg_tables
     WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY 1`;
  const found: Record<string, string[]> = {};
  for (const { name } of tables) {
    const rows = await db.$queryRawUnsafe<{ row: string }[]>(
      `SELECT to_jsonb(t)::text AS row FROM "${name}" t ORDER BY 1`,
    );
    found[name] = rows.map(({ row }) => row);
  }
  return found;
}

describe("the tables the deletion covers", () => {
  it("are all that belong to a workspace: a new one must be added to DELETION_ORDER", () => {
    const owned = Object.entries(MODEL_SCOPES)
      .filter(([, { kind }]) => kind === "tenant" || kind === "outbox")
      .map(([name]) => name);
    expect([...DELETION_ORDER].sort()).toEqual(owned.sort());
  });

  it("are all in the test's workspace, and so is every table of an account", async () => {
    const before = await everything();
    await fullWorkspace(db, "Filled");
    const now = await everything();
    const same = Object.keys(now).filter((name) => now[name].length === before[name].length);
    // Hashed counters, the app's own notes, and the deletion itself.
    expect(same).toEqual(["app_meta", "rate_limits", "workspace_deletions"]);
  });
});

describe("a workspace whose waiting time is over", () => {
  it("is gone with its files and accounts, and nothing else changes", async () => {
    const other = await withFiles("Other");
    // Somebody elsewhere has an address that a person here once had or wanted.
    const w = await withFiles("Gone");
    const elsewhere = `old-${w.admin.email}`;
    await db.user.update({ where: { id: other.manager.userId }, data: { email: elsewhere } });
    await db.outboundEmail.create({ data: { to: elsewhere, subject: "Sign in", body: "Theirs" } });
    await db.verificationToken.create({
      data: { identifier: elsewhere, token: hex(32), expires: after(new Date(), DAY_MS) },
    });
    const ids = [w.workspaceId, w.name, ...[w.admin, w.secondAdmin, w.manager, w.clientUser].flatMap(
      ({ userId, membershipId, email }) => [userId, membershipId, `"${email}"`, `"new-${email}"`],
    )];
    const isTheirs = (row: string) => ids.some((id) => row.includes(id));
    const before = await everything();

    await deleteNow(w);

    const now = await everything();
    const kept: string[] = [];
    for (const [table, rows] of Object.entries(now)) {
      const untouched = before[table].filter((row) => !isTheirs(row));
      const fresh = rows.filter((row) => !before[table].includes(row));
      expect(rows.filter((row) => !fresh.includes(row) && !isTheirs(row)), table).toEqual(untouched);
      if (rows.some(isTheirs)) kept.push(table);
    }
    // The proof of consent without a name, the last emails and their jobs, and the line that stays.
    expect(kept).toEqual(["consent_records", "outbound_emails", "scheduled_jobs", "workspace_deletions"]);
    const left = now.consent_records.filter(isTheirs).join() + now.scheduled_jobs.filter(isTheirs).join();
    expect(left).not.toMatch(/@|Asha|Kabir/);
    expect(await rowOf(w)).toMatchObject({ deletedAt: DUE, plannedById: null, filesLeft: [] });
    expect(await filesOf(w)).toEqual([]);
    expect(await filesOf(other)).toHaveLength(3);
    expect(await findActiveActor({ email: w.admin.email }, db)).toBeNull();
    expect(await db.outboundEmail.count({ where: { to: elsewhere, body: "Theirs" } })).toBe(1);
    expect(await db.verificationToken.count({ where: { identifier: elsewhere } })).toBe(1);
  });

  it("tells every Admin, and only them, with emails that go after a week", async () => {
    const w = await withFiles("Told");
    await deleteNow(w);
    for (const { email } of [w.admin, w.secondAdmin]) {
      const found = await mails(email);
      expect(found).toMatchObject([
        { subject: `${w.name} was deleted`, status: "SENT", workspaceId: null },
      ]);
      expect(found[0].body).toContain("were deleted on 7 January 2027, as Asha Told asked on 24 December 2026");
    }
    expect(await mails(w.manager.email)).toEqual([]);
    expect(await mails(w.clientUser.email)).toEqual([]);
  });

  it("lets its people start again as new with the same address", async () => {
    const w = await withFiles("Again");
    await deleteNow(w);
    const made = await createWorkspaceWithAdmin(db, {
      businessName: "Second start",
      name: "Asha",
      email: w.admin.email,
    });
    expect(made.userId).not.toBe(w.admin.userId);
    const actor = await findActiveActor({ email: w.admin.email }, db);
    expect(actor).toMatchObject({ role: "ADMIN", userId: made.userId });
    expect(actor!.workspaceId).not.toBe(w.workspaceId);
  });

  it("ends the workspace's own chain of jobs, also one that was just made", async () => {
    const w = await withFiles("Ticking");
    await deleteNow(w);
    const late = { workspaceId: w.workspaceId, kind: "notify.tick", dedupeKey: `late:${hex()}`, runAt: DUE };
    const job = await db.scheduledJob.create({ data: late });
    await notifyTickHandler(job, { now: DUE, db });
    expect(await db.scheduledJob.count({ where: { workspaceId: w.workspaceId } })).toBe(1);
    // The next hour's run takes away what was still being written.
    await minute(w, after(DUE, HOUR));
    expect(await db.scheduledJob.count({ where: { workspaceId: w.workspaceId } })).toBe(0);
    // A day later there is nothing left to do.
    expect(await seedWorkspaceDeletions(after(DUE, 2 * DAY_MS), db)).toBe(0);
  });
});

describe("a deletion that does not get through", () => {
  it("deletes nothing when it stops among the records, and is done again", async () => {
    const w = await withFiles("Stopped");
    await plan(w);
    await minute(w, REMINDER);
    // The last table but one refuses.
    await db.$executeRawUnsafe(`
      CREATE FUNCTION refuse_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'stopped'; END; $$`);
    await db.$executeRawUnsafe(
      "CREATE TRIGGER refuse BEFORE DELETE ON client_companies FOR EACH ROW EXECUTE FUNCTION refuse_deletion()",
    );
    const before = await everything();
    expect(await minute(w, DUE)).toMatchObject({ done: 0, retried: 1 });
    const now = await everything();
    expect({ ...now, scheduled_jobs: [] }).toEqual({ ...before, scheduled_jobs: [] });
    expect(await filesOf(w)).toHaveLength(3);

    await db.$executeRawUnsafe("DROP TRIGGER refuse ON client_companies");
    await db.$executeRawUnsafe("DROP FUNCTION refuse_deletion()");
    expect(await minute(w, after(DUE, 2 * MINUTE))).toMatchObject({ done: 1 });
    expect(await exists(w)).toBe(false);
    expect(await filesOf(w)).toEqual([]);
  });

  it("goes on with the files until they are gone, while nobody can get in", async () => {
    const w = await withFiles("Stuck");
    const [stuck] = w.files;
    const broken = (): FileStorage => ({
      ...storage(),
      delete: async (key) => {
        if (key === stuck) throw new Error("in use");
        await storage().delete(key);
      },
    });
    expect(await deleteNow(w, broken)).toMatchObject({ retried: 1 });
    expect(await exists(w)).toBe(false);
    expect(await findActiveActor({ userId: w.admin.userId }, db)).toBeNull();
    expect(await filesOf(w)).toEqual([stuck]);
    expect(await rowOf(w)).toMatchObject({ filesLeft: [stuck] });

    // The job gives up after five tries, and the next hour begins again.
    for (const minutes of [2, 5, 10, 20]) await minute(w, after(DUE, minutes * MINUTE), broken);
    expect(
      await db.scheduledJob.count({
        where: { dedupeKey: { startsWith: deletionJobPrefix(w.workspaceId) }, status: "FAILED" },
      }),
    ).toBe(1);
    await minute(w, after(DUE, 3 * DAY_MS));
    expect(await filesOf(w)).toEqual([]);
    expect(await rowOf(w)).toMatchObject({ filesLeft: [], deletedAt: DUE });
    // One last email, however often it ran.
    expect(await mails(w.admin.email)).toHaveLength(1);
  });

  it("does not mind a file that is gone already", async () => {
    const w = await fullWorkspace(db, "Fileless");
    expect(await deleteNow(w)).toMatchObject({ done: 1 });
    expect(await exists(w)).toBe(false);
  });
});

describe("a deletion before its time", () => {
  it("does nothing until the date, and reminds every Admin once, the day before", async () => {
    const w = await withFiles("Waiting");
    expect(await plan(w)).toEqual({ status: "planned", dueAt: DUE });
    await minute(w, after(REMINDER, -MINUTE));
    expect(await rowOf(w)).toMatchObject({ remindedAt: null });
    for (const ms of [0, MINUTE, 2 * HOUR, DAY_MS - MINUTE]) await minute(w, after(REMINDER, ms));
    expect(await exists(w)).toBe(true);
    expect(await rowOf(w)).toMatchObject({ remindedAt: REMINDER, dueAt: DUE });
    for (const { email } of [w.admin, w.secondAdmin]) {
      const found = await mails(email);
      expect(found.map(({ subject }) => subject)).toEqual([
        `${w.name} will be deleted on 7 January 2027`,
        `Tomorrow: ${w.name} will be deleted`,
      ]);
      expect(found[0].body).toContain("Asha Waiting asked to delete");
      expect(found[1].body).toContain("is deleted tomorrow, 7 January 2027, at about 10:30 IST");
      for (const { body } of found) expect(body).toMatch(/https?:\/\/\S+\/settings\/delete-workspace$/);
    }
    expect(await mails(w.manager.email)).toEqual([]);
  });

  it("waits a day more when the reminder is late", async () => {
    const w = await withFiles("Late");
    await plan(w);
    const back = after(DUE, 3 * HOUR);
    await minute(w, back);
    expect(await exists(w)).toBe(true);
    expect(await rowOf(w)).toMatchObject({ remindedAt: back, dueAt: after(back, DAY_MS) });
    expect((await mails(w.admin.email)).at(-1)!.body).toContain("tomorrow, 8 January 2027");
    await minute(w, after(back, DAY_MS));
    expect(await exists(w)).toBe(false);
  });

  it("is refused by the store itself, whoever calls it", async () => {
    const w = await withFiles("Early");
    expect(await deleteWorkspaceRecords(w.workspaceId, DUE, db)).toBe(false);
    await plan(w);
    expect(await deleteWorkspaceRecords(w.workspaceId, DUE, db)).toBe(false);
    expect(await deleteWorkspaceRecords("", DUE, db)).toBe(false);
    expect(await exists(w)).toBe(true);
  });

  it("leaves the activity log append-only", async () => {
    const w = await withFiles("Logged");
    const wipe = (named: string) =>
      db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('opentask.workspace_deletion', ${named}, true)`;
        await tx.activityEntry.deleteMany({ where: { workspaceId: w.workspaceId } });
      });
    await expect(wipe(w.workspaceId)).rejects.toThrow("append-only");
    await plan(w);
    await expect(wipe(w.workspaceId)).rejects.toThrow("append-only");
    await minute(w, REMINDER);
    await expect(db.activityEntry.deleteMany({ where: { workspaceId: w.workspaceId } })).rejects.toThrow("append-only");
    await expect(wipe("another")).rejects.toThrow("append-only");
    expect(await db.activityEntry.count({ where: { workspaceId: w.workspaceId } })).toBe(1);
  });
});

describe("asking and cancelling", () => {
  it("needs an active Admin and the exact name", async () => {
    const w = await withFiles("Asked");
    for (const person of [w.manager, w.clientUser]) {
      const actor = await actorOf(person);
      expect(await planWorkspaceDeletion(actor, w.name, db)).toEqual({ status: "forbidden" });
      expect(await cancelWorkspaceDeletion(actor, db)).toEqual({ status: "forbidden" });
      // An actor whose role was taken away since the page was drawn.
      expect(await planWorkspaceDeletion({ ...actor, role: "ADMIN" }, w.name, db)).toEqual({ status: "forbidden" });
    }
    const admin = await actorOf(w.admin);
    for (const typed of [w.name.toLowerCase(), `${w.name} `, "", null, { name: w.name }]) {
      expect(await planWorkspaceDeletion(admin, typed, db)).toEqual({ status: "wrong-name" });
    }
    expect(await rowOf(w)).toBeNull();
    const other = await withFiles("Asker");
    expect(
      await planWorkspaceDeletion({ ...(await actorOf(other.admin)), workspaceId: w.workspaceId }, w.name, db),
    ).toEqual({ status: "forbidden" });
  });

  it("plans once when two Admins ask at the same moment", async () => {
    const w = await withFiles("Twice");
    const [first, second] = await Promise.all([actorOf(w.admin), actorOf(w.secondAdmin)]);
    const answers = await Promise.all([
      planWorkspaceDeletion(first, w.name, db, START),
      planWorkspaceDeletion(second, w.name, db, after(START, HOUR)),
    ]);
    expect(answers.map(({ status }) => status).sort()).toEqual(["already", "planned"]);
    const row = await rowOf(w);
    for (const answer of answers) expect(answer).toMatchObject({ dueAt: row!.dueAt });
    expect(await mails(w.admin.email)).toHaveLength(1);
    expect(await readPlannedDeletion(first, db)).toMatchObject({ dueAt: row!.dueAt });
  });

  it("can be cancelled by any Admin, even at the last moment, and then nothing is deleted", async () => {
    const w = await withFiles("Kept");
    await plan(w);
    await minute(w, REMINDER);
    const other = await actorOf(w.secondAdmin);
    expect(await readPlannedDeletion(other, db)).toEqual({ dueAt: DUE, plannedAt: START, plannedBy: "Asha Kept" });
    // The job is made, but has not run.
    await seedWorkspaceDeletions(DUE, db);
    expect(await cancelWorkspaceDeletion(other, db, DUE)).toEqual({ status: "cancelled" });
    await minute(w, DUE);
    await minute(w, after(DUE, DAY_MS));
    expect(await exists(w)).toBe(true);
    expect(await filesOf(w)).toHaveLength(3);
    expect(await readPlannedDeletion(other, db)).toBeNull();
    for (const { email } of [w.admin, w.secondAdmin]) {
      const last = (await mails(email)).at(-1)!;
      expect(last).toMatchObject({ subject: `${w.name} will not be deleted`, status: "SENT" });
      expect(last.body).toContain("Kabir Kept cancelled the deletion");
    }
    expect(await cancelWorkspaceDeletion(other, db)).toEqual({ status: "none" });
    // It can be planned again, with a date and a reminder of its own.
    expect(await plan(w, DUE)).toEqual({ status: "planned", dueAt: after(DUE, 14 * DAY_MS) });
    expect(await rowOf(w)).toMatchObject({ remindedAt: null });
  });

  it("has one winner when it is cancelled while it is being deleted", async () => {
    for (let round = 0; round < 5; round += 1) {
      const w = await withFiles("Race");
      await plan(w);
      await minute(w, REMINDER);
      const other = await actorOf(w.secondAdmin);
      const [cancelled, deleted] = await Promise.all([
        cancelWorkspaceDeletion(other, db, DUE),
        deleteWorkspaceRecords(w.workspaceId, DUE, db),
      ]);
      expect(cancelled.status).toBe(deleted ? "forbidden" : "cancelled");
      expect(await exists(w)).toBe(!deleted);
    }
  });
});

describe("a workspace that a backup brought back", () => {
  it("is deleted again, without another email", async () => {
    const w = await withFiles("Restored");
    await deleteNow(w);
    // As deploy/backup.sh leaves it: the old rows, and the newest list of deletions.
    const back = await fullWorkspace(db, "Back");
    await db.workspaceDeletion.create({
      data: { workspaceId: back.workspaceId, plannedAt: START, dueAt: DUE, remindedAt: REMINDER, deletedAt: DUE },
    });
    for (const key of back.files) await writeFile(join(directory, key), "bytes");
    const now = after(DUE, 20 * DAY_MS);
    // Too late to cancel, for the few minutes that its people can sign in again.
    const admin = await actorOf(back.admin);
    expect(await readPlannedDeletion(admin, db)).toBeNull();
    expect(await cancelWorkspaceDeletion(admin, db, now)).toEqual({ status: "none" });
    await minute(back, now);
    expect(await exists(back)).toBe(false);
    expect(await filesOf(back)).toEqual([]);
    expect(await rowOf(back)).toMatchObject({ deletedAt: DUE, filesLeft: [] });
    expect(await mails(back.admin.email)).toEqual([]);
    expect(await db.user.count({ where: { id: back.admin.userId } })).toBe(0);
  });
});
