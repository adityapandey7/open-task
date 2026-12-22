// E11 S91: exporting everything in a workspace, against a real database and a
// temporary file store. Completeness (records and files), another workspace's
// data absent, phone numbers only for the Admin who asked, who may ask and
// download, the 24 hours, one live export, a failed export and its cleanup.
// Every assertion is on this test's own workspaces.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  EXPORT_EXPIRE_JOB,
  EXPORT_LINK_MS,
  EXPORT_TABLES,
  EXPORT_WORKSPACE_JOB,
  exportJobKey,
  expireJobKey,
} from "../../src/lib/workspace-export";
import { forWorkspace, NameTakenError } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { runDueJobs, type JobHandlers } from "../../src/server/jobs";
import { localStorage } from "../../src/server/storage";
import type { WorkActor } from "../../src/server/work/actor";
import { uploadFile } from "../../src/server/work/deliverables";
import { createTask } from "../../src/server/work/tasks";
import {
  createExpireHandler,
  createExportHandler,
  openWorkspaceDownload,
  openWorkspaceExport,
  requestWorkspaceExport,
} from "../../src/server/work/workspace-export";
import { companyFor } from "../support/client-user";
import { seedTwoWorkspaces } from "../support/isolation";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";
import { unzipText } from "../support/unzip";

const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "opentask-export-"));
  await createMigratedDatabase(url, configured);
});
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
  await rm(directory, { recursive: true, force: true });
});

const store = localStorage;
const hex = () => randomBytes(8).toString("hex");
const files = async () => (await readdir(directory)).sort();
const storage = () => store(directory);
const MINUTE = 60_000;

const handlers = (): JobHandlers => ({
  [EXPORT_WORKSPACE_JOB]: createExportHandler({ storage: storage() }),
  [EXPORT_EXPIRE_JOB]: createExpireHandler({ storage: storage() }),
});

type Role = WorkActor["role"];

async function person(workspaceId: string, role: Role, name: string, phone?: string) {
  const user = await db.user.create({
    data: { email: `${hex()}@example.test`, name, phone: phone ?? null },
  });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId: await companyFor(db, workspaceId, role) },
  });
  return { workspaceId, membershipId: id, role } as WorkActor;
}

const PDF = Buffer.from(`%PDF-1.7\n${"x".repeat(100)} workspace-file`);

/** A file for `uploadFile`. */
const upload = (bytes: Buffer, name: string) => ({
  name,
  size: bytes.length,
  content: (async function* () {
    yield bytes;
  })(),
});

async function site(seed: { workspaceId: string; membershipId: string }, label: string) {
  const admin: WorkActor = { workspaceId: seed.workspaceId, membershipId: seed.membershipId, role: "ADMIN" };
  const data = forWorkspace(admin, db);
  const id = hex();
  const client = await data.clients.create(`${label} client ${id}`);
  const made = await createTask(
    admin,
    {
      title: `${label} task ${id}`,
      description: "",
      clientId: client.id,
      projectId: "",
      ownerId: admin.membershipId,
      statusId: "",
      priority: "MEDIUM",
      startDate: "",
      dueDate: "",
    },
    db,
  );
  if (made.status !== "ok") throw new Error(JSON.stringify(made));
  const put = await uploadFile(admin, made.key, upload(PDF, `${label}-plan-${id}.pdf`), "", db, storage);
  if (put.status !== "ok") throw new Error(JSON.stringify(put));
  return { id, admin, client, taskKey: made.key, title: `${label} task ${id}`, file: `${label}-plan-${id}.pdf` };
}

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  const a = await site(seeded.a, "Alpha");
  const b = await site(seeded.b, "Bravo");
  const hostile = await person(seeded.a.workspaceId, "ADMIN", `Second Admin ${hex()}`, "+912222222222");
  const manager = await person(seeded.a.workspaceId, "MANAGER", `Manager ${hex()}`, "+913333333333");
  const member = await person(seeded.a.workspaceId, "MEMBER", `Member ${hex()}`, "+914444444444");
  const guest = await person(seeded.a.workspaceId, "GUEST", `Guest ${hex()}`);
  const client = await person(seeded.a.workspaceId, "CLIENT", `Client ${hex()}`);
  const two = a.admin;
  await db.user.update({
    where: { id: (await db.membership.findUniqueOrThrow({ where: { id: two.membershipId } })).userId },
    data: { name: `First Admin ${hex()}`, phone: "+911111111111" },
  });
  await person(seeded.b.workspaceId, "MEMBER", `Bravo member ${hex()}`, "+915555555555");
  return { a, b, second: hostile, manager, member, guest, client };
}
type World = Awaited<ReturnType<typeof world>>;

/** Asks as `actor`, then runs that export's job. */
async function exportAs(actor: WorkActor, now = new Date()) {
  const asked = await requestWorkspaceExport(actor, db, now, storage());
  if (asked.status !== "ok") throw new Error(JSON.stringify(asked));
  const run = await runDueJobs({
    now: new Date(now.getTime() + MINUTE),
    handlers: handlers(),
    db,
    dedupePrefix: exportJobKey(asked.id),
  });
  expect(run.errors).toEqual([]);
  return asked.id;
}

/** The answer of a download, with the file it opened closed again. */
async function statusOf(actor: WorkActor, id: string, now = new Date()) {
  const opened = await openWorkspaceDownload(actor, id, db, now, storage());
  if (opened.status === "ok") opened.content.destroy();
  return opened.status;
}

async function zipOf(actor: WorkActor, id: string, now = new Date()) {
  const opened = await openWorkspaceDownload(actor, id, db, now, storage());
  if (opened.status !== "ok") throw new Error("not available");
  const chunks: Buffer[] = [];
  for await (const chunk of opened.content) chunks.push(chunk as Buffer);
  return { zip: Buffer.concat(chunks), size: opened.size, fileName: opened.fileName };
}

describe("an export of everything", () => {
  it("holds every record and every file of the workspace, and counts them", async () => {
    const w = await world();
    const id = await exportAs(w.a.admin);
    const { zip, size, fileName } = await zipOf(w.a.admin, id);
    expect(size).toBe(zip.length);
    expect(fileName).toMatch(/^workspace-a-export-\d{4}-\d{2}-\d{2}\.zip$/);
    const entries = unzipText(zip);
    const names = Object.keys(entries);
    expect(names).toEqual(
      expect.arrayContaining(["README.txt", "data.json", ...EXPORT_TABLES.map((t) => `csv/${t.file}.csv`)]),
    );
    expect(entries["csv/clients.csv"]).toContain(w.a.client.name);
    expect(entries["csv/tasks.csv"]).toContain(w.a.title);
    expect(entries["README.txt"]).toContain("csv/tasks.csv");

    const data = JSON.parse(entries["data.json"]) as { tables: Record<string, Record<string, unknown>[]> };
    expect(Object.keys(data.tables)).toEqual(EXPORT_TABLES.map((t) => t.file));
    expect(data.tables.tasks.map((t) => t.title)).toContain(w.a.title);
    // Row counts in the file match the database for this workspace.
    expect(data.tables.tasks).toHaveLength(await db.task.count({ where: { workspaceId: w.a.admin.workspaceId } }));
    expect(data.tables.activity).toHaveLength(
      await db.activityEntry.count({ where: { workspaceId: w.a.admin.workspaceId } }),
    );
    expect(data.tables.members).toHaveLength(
      await db.membership.count({ where: { workspaceId: w.a.admin.workspaceId } }),
    );

    // The uploaded file, byte for byte, where the spreadsheet says it is.
    const deliverable = await db.deliverable.findFirstOrThrow({ where: { workspaceId: w.a.admin.workspaceId } });
    const path = String(data.tables.deliverables[0].exportPath);
    expect(path).toBe(`files/${deliverable.id}-${w.a.file}`);
    expect(entries[path]).toBe(PDF.toString("utf8"));
    expect(entries["csv/deliverables.csv"]).toContain(path);
    expect(entries["csv/deliverables.csv"]).not.toContain(deliverable.storageKey!);

    const row = await db.workspaceExport.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({
      status: "READY",
      tableCount: EXPORT_TABLES.length,
      fileCount: 1,
      fileName,
      size,
    });
    expect(row.recordCount).toBe(Object.values(data.tables).reduce((n, rows) => n + rows.length, 0));
    expect(row.expiresAt!.getTime() - row.finishedAt!.getTime()).toBe(EXPORT_LINK_MS);
  });

  it("holds nothing from another workspace", async () => {
    const w = await world();
    const id = await exportAs(w.a.admin);
    const { zip } = await zipOf(w.a.admin, id);
    const entries = unzipText(zip);
    const all = Object.values(entries).join("\n");
    for (const foreign of [w.b.client.name, w.b.title, w.b.file, w.b.admin.workspaceId, w.b.admin.membershipId]) {
      expect(all, foreign).not.toContain(foreign);
    }
    expect(all).not.toContain("+915555555555");
    expect(Object.keys(entries).filter((name) => name.includes(w.b.file))).toEqual([]);
    const data = JSON.parse(entries["data.json"]) as { tables: Record<string, Record<string, unknown>[]> };
    for (const [table, rows] of Object.entries(data.tables)) {
      for (const record of rows) {
        if ("workspaceId" in record) {
          expect(record.workspaceId, table).toBe(w.a.admin.workspaceId);
        }
      }
    }
    expect(data.tables.workspace).toHaveLength(1);
    expect(data.tables.workspace[0].id).toBe(w.a.admin.workspaceId);
  });

  it("leaves out link secrets, and writes phone numbers only for the Admin who asked", async () => {
    const w = await world();
    await db.invitation.create({
      data: {
        workspaceId: w.a.admin.workspaceId,
        email: `${hex()}@example.test`,
        role: "MEMBER",
        invitedById: w.a.admin.membershipId,
        tokenHash: `secret-hash-${hex()}`,
        expires: new Date(Date.now() + 86_400_000),
      },
    });
    const first = await exportAs(w.a.admin);
    const text = Object.values(unzipText((await zipOf(w.a.admin, first)).zip)).join("\n");
    expect(text).not.toContain("secret-hash-");
    expect(text).toContain("+911111111111");
    for (const other of ["+912222222222", "+913333333333", "+914444444444"]) {
      expect(text, other).not.toContain(other);
    }
    // The members' names and emails are there.
    const members = unzipText((await zipOf(w.a.admin, first)).zip)["csv/members.csv"];
    expect(members).toContain("Member ");
    expect(members).toMatch(/@example\.test/);

    // Another Admin asks next: now their number is in, and the first Admin's is not.
    const second = await exportAs(w.second);
    const next = Object.values(unzipText((await zipOf(w.second, second)).zip)).join("\n");
    expect(next).toContain("+912222222222");
    for (const other of ["+911111111111", "+913333333333", "+914444444444"]) {
      expect(next, other).not.toContain(other);
    }
  });
});

describe("who may ask and download", () => {
  it("lets only an Admin of the workspace ask, read the page or download", async () => {
    const w = await world();
    const before = await db.workspaceExport.count({ where: { workspaceId: w.a.admin.workspaceId } });
    for (const who of [w.manager, w.member, w.guest, w.client]) {
      expect(await requestWorkspaceExport(who, db, new Date(), storage())).toEqual({ status: "denied" });
      expect(await openWorkspaceExport(who, "Alpha", db)).toEqual({ status: "denied" });
    }
    expect(await db.workspaceExport.count({ where: { workspaceId: w.a.admin.workspaceId } })).toBe(before);

    const id = await exportAs(w.a.admin);
    for (const who of [w.manager, w.member, w.guest, w.client, w.b.admin]) {
      expect(await openWorkspaceDownload(who, id, db, new Date(), storage()), who.role).toEqual({
        status: "unavailable",
      });
    }
    // Another Admin of the same workspace may.
    expect(await statusOf(w.second, id)).toBe("ok");
    // And an id that does not exist answers alike.
    expect(await openWorkspaceDownload(w.a.admin, randomUUID(), db, new Date(), storage())).toEqual({
      status: "unavailable",
    });
  });

  it("refuses an Admin whose role changed after the page was drawn", async () => {
    const w = await world();
    const stale: WorkActor = { ...w.manager, role: "ADMIN" };
    expect(await requestWorkspaceExport(stale, db, new Date(), storage())).toEqual({ status: "denied" });
  });

  it("refuses a link after its 24 hours, and the job removes the file", async () => {
    const w = await world();
    const start = new Date();
    const id = await exportAs(w.a.admin, start);
    const row = await db.workspaceExport.findUniqueOrThrow({ where: { id } });
    const key = row.storageKey!;
    expect(await files()).toContain(key);
    const justBefore = new Date(row.expiresAt!.getTime() - 1000);
    expect(await statusOf(w.a.admin, id, justBefore)).toBe("ok");
    expect((await openWorkspaceDownload(w.a.admin, id, db, row.expiresAt!, storage())).status).toBe("unavailable");
    expect(await openWorkspaceExport(w.a.admin, "Alpha", db, row.expiresAt!)).toMatchObject({
      view: { phase: "expired" },
    });

    // The expiry job does nothing early, and everything at the time.
    const early = await runDueJobs({
      now: new Date(row.expiresAt!.getTime() - MINUTE),
      handlers: handlers(),
      db,
      dedupePrefix: expireJobKey(id),
    });
    expect(early.claimed).toBe(0);
    const late = await runDueJobs({
      now: new Date(row.expiresAt!.getTime() + MINUTE),
      handlers: handlers(),
      db,
      dedupePrefix: expireJobKey(id),
    });
    expect(late).toMatchObject({ claimed: 1, done: 1 });
    expect((await db.workspaceExport.findUniqueOrThrow({ where: { id } })).status).toBe("EXPIRED");
    expect(await files()).not.toContain(key);
  });
});

describe("one live export for each workspace", () => {
  it("answers busy while one is being made, whichever Admin asks", async () => {
    const w = await world();
    const first = await requestWorkspaceExport(w.a.admin, db, new Date(), storage());
    expect(first.status).toBe("ok");
    expect(await requestWorkspaceExport(w.a.admin, db, new Date(), storage())).toEqual({ status: "busy" });
    expect(await requestWorkspaceExport(w.second, db, new Date(), storage())).toEqual({ status: "busy" });
    expect(await openWorkspaceExport(w.second, "Alpha", db)).toMatchObject({
      view: { phase: "preparing", mine: false },
    });
    expect(await db.workspaceExport.count({ where: { workspaceId: w.a.admin.workspaceId } })).toBe(1);
    // The other workspace is not held up by it.
    expect((await requestWorkspaceExport(w.b.admin, db, new Date(), storage())).status).toBe("ok");
  });

  it("makes one export of two asks at the same moment", async () => {
    const w = await world();
    const answers = await Promise.all([
      requestWorkspaceExport(w.a.admin, db, new Date(), storage()),
      requestWorkspaceExport(w.second, db, new Date(), storage()),
      requestWorkspaceExport(w.a.admin, db, new Date(), storage()),
    ]);
    expect(answers.map((a) => a.status).sort()).toEqual(["busy", "busy", "ok"]);
    expect(await db.workspaceExport.count({ where: { workspaceId: w.a.admin.workspaceId } })).toBe(1);
  });

  it("is held by the database too", async () => {
    const w = await world();
    const data = forWorkspace(w.a.admin, db);
    await data.exports.begin(w.a.admin.membershipId);
    await expect(data.exports.begin(w.a.admin.membershipId)).rejects.toThrow(NameTakenError);
  });

  it("replaces a ready export when asked again, and deletes its file", async () => {
    const w = await world();
    const old = await exportAs(w.a.admin);
    const oldKey = (await db.workspaceExport.findUniqueOrThrow({ where: { id: old } })).storageKey!;
    expect(await files()).toContain(oldKey);
    const fresh = await requestWorkspaceExport(w.second, db, new Date(), storage());
    expect(fresh.status).toBe("ok");
    expect((await db.workspaceExport.findUniqueOrThrow({ where: { id: old } })).status).toBe("EXPIRED");
    expect(await files()).not.toContain(oldKey);
    expect((await openWorkspaceDownload(w.a.admin, old, db, new Date(), storage())).status).toBe("unavailable");
  });

  it("shows every Admin a ready export, and who asked", async () => {
    const w = await world();
    const id = await exportAs(w.a.admin);
    const seen = await openWorkspaceExport(w.second, "Alpha", db);
    expect(seen).toMatchObject({
      status: "ok",
      view: { phase: "ready", id, mine: false, requestedBy: expect.stringContaining("First Admin") },
    });
    expect(await openWorkspaceExport(w.a.admin, "Alpha", db)).toMatchObject({ view: { mine: true } });
  });
});

describe("an export that fails", () => {
  it("keeps no file, says which kind of problem, and may be asked again", async () => {
    const w = await world();
    // A file whose bytes are gone from storage.
    const row = await db.deliverable.findFirstOrThrow({ where: { workspaceId: w.a.admin.workspaceId } });
    const before = await files();
    await storage().delete(row.storageKey!);
    const id = await exportAs(w.a.admin);
    const failed = await db.workspaceExport.findUniqueOrThrow({ where: { id } });
    expect(failed).toMatchObject({ status: "FAILED", failure: "files", storageKey: null, step: "files" });
    expect(await files()).toEqual(before.filter((name) => name !== row.storageKey));
    const view = await openWorkspaceExport(w.a.admin, "Alpha", db);
    expect(view).toMatchObject({ view: { phase: "failed", failure: "files" } });
    if (view.status === "ok") expect(view.view.reference).toMatch(/^EXP-[0-9A-F]{4}$/);
    expect((await openWorkspaceDownload(w.a.admin, id, db, new Date(), storage())).status).toBe("unavailable");
    // The failed one does not hold the workspace.
    expect((await requestWorkspaceExport(w.a.admin, db, new Date(), storage())).status).toBe("ok");
  });

  it("fails when the Admin who asked can no longer export", async () => {
    const w = await world();
    const asked = await requestWorkspaceExport(w.second, db, new Date(), storage());
    if (asked.status !== "ok") throw new Error("not asked");
    await db.membership.update({ where: { id: w.second.membershipId }, data: { role: "MANAGER" } });
    await runDueJobs({
      now: new Date(Date.now() + MINUTE),
      handlers: handlers(),
      db,
      dedupePrefix: exportJobKey(asked.id),
    });
    expect(await db.workspaceExport.findUniqueOrThrow({ where: { id: asked.id } })).toMatchObject({
      status: "FAILED",
      failure: "other",
    });
  });

  it("shows an export whose job is gone as stopped, and a new request replaces it", async () => {
    const w = await world();
    const asked = await requestWorkspaceExport(w.a.admin, db, new Date(), storage());
    if (asked.status !== "ok") throw new Error("not asked");
    await db.scheduledJob.deleteMany({ where: { dedupeKey: exportJobKey(asked.id) } });
    // Just asked for: still counted as being made, as the job is queued a moment later.
    expect(await openWorkspaceExport(w.a.admin, "Alpha", db)).toMatchObject({ view: { phase: "preparing" } });
    const later = new Date(Date.now() + 5 * MINUTE);
    expect(await openWorkspaceExport(w.a.admin, "Alpha", db, later)).toMatchObject({
      view: { phase: "failed", failure: "other" },
    });
    const again = await requestWorkspaceExport(w.a.admin, db, later, storage());
    expect(again.status).toBe("ok");
    expect((await db.workspaceExport.findUniqueOrThrow({ where: { id: asked.id } })).status).toBe("FAILED");
  });

  it("does nothing for a job whose export is no longer being made", async () => {
    const w = await world();
    const id = await exportAs(w.a.admin);
    const key = (await db.workspaceExport.findUniqueOrThrow({ where: { id } })).storageKey;
    const before = await files();
    await createExportHandler({ storage: storage() })(
      { workspaceId: w.a.admin.workspaceId, payload: { exportId: id } } as never,
      { now: new Date(), db },
    );
    expect(await files()).toEqual(before);
    expect((await db.workspaceExport.findUniqueOrThrow({ where: { id } })).storageKey).toBe(key);
  });
});

describe("tenant isolation of the export's own reads", () => {
  it("reads only this workspace's tables and exports", async () => {
    const w: World = await world();
    const id = await exportAs(w.b.admin);
    const a = forWorkspace(w.a.admin, db);
    expect(await a.exports.get(id)).toBeNull();
    expect((await a.exports.page("Task", null, 1000)).map((t) => t.workspaceId)).toEqual([
      w.a.admin.workspaceId,
    ]);
    expect(await a.exports.page("Workspace", null, 10)).toMatchObject([{ id: w.a.admin.workspaceId }]);
    expect(await a.exports.count("Task")).toBe(1);
    expect((await a.exports.files(null, 10)).map((f) => f.fileName)).toEqual([w.a.file]);
    expect(await a.exports.fileCount()).toBe(1);
    expect(await a.exports.latest()).toBeNull();
    await expect(a.exports.page("User" as never, null, 1)).rejects.toThrow(TypeError);
  });
});
