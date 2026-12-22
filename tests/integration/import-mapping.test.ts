// E09 S75: mapping an uploaded file and previewing it, against a real database:
// who may, rows checked against this workspace's real clients, people and
// statuses, a Manager's client limit, what is stored on save, stale batches and
// two workspaces apart. Every assertion is on this test's own workspace.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import {
  openImportMapping,
  previewImport,
  saveImportMapping,
  type MappingRead,
  type Preview,
} from "../../src/server/work/import-mapping";
import { uploadImportFile } from "../../src/server/work/imports";
import { companyFor } from "../support/client-user";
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
beforeAll(() => createMigratedDatabase(url, configured));
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
});

const hex = () => randomBytes(8).toString("hex");

async function person(workspaceId: string, role: WorkActor["role"], name: string) {
  const user = await db.user.create({
    data: { email: `${hex()}@example.test`, name },
  });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId: await companyFor(db, workspaceId, role) },
  });
  return { workspaceId, membershipId: id, role } as WorkActor;
}

async function world() {
  const { a, b } = await seedTwoWorkspaces(db);
  const admin: WorkActor = { workspaceId: a.workspaceId, membershipId: a.membershipId, role: "ADMIN" };
  const data = forWorkspace(admin, db);
  const id = hex();
  const north = await data.clients.create(`Northwind ${id}`);
  const blue = await data.clients.create(`Bluebird ${id}`);
  const lumen = await data.clients.create(`Lumen ${id}`);
  const email = await data.projects.create(north.id, `Email ${id}`);
  const neha = await person(a.workspaceId, "MEMBER", `Neha ${id}`);
  const manager = await person(a.workspaceId, "MANAGER", `Karan ${id}`);
  await data.clients.addManagers(north.id, [manager.membershipId]);
  await data.clients.addManagers(blue.id, [manager.membershipId]);
  const otherAdmin: WorkActor = { workspaceId: b.workspaceId, membershipId: b.membershipId, role: "ADMIN" };
  const foreign = await forWorkspace(otherAdmin, db).clients.create(`Foreign ${id}`);
  return {
    id,
    workspaceId: a.workspaceId,
    admin,
    manager,
    member: await person(a.workspaceId, "MEMBER", `M ${id}`),
    guest: await person(a.workspaceId, "GUEST", `G ${id}`),
    client: await person(a.workspaceId, "CLIENT", `C ${id}`),
    neha,
    north,
    blue,
    lumen,
    email,
    other: otherAdmin,
    foreign,
  };
}
type World = Awaited<ReturnType<typeof world>>;

async function* once(bytes: Buffer) {
  yield bytes;
}

/** Uploads a CSV as `actor` and returns the batch id. */
async function upload(actor: WorkActor, lines: string[]) {
  const body = Buffer.from(lines.join("\r\n") + "\r\n", "utf8");
  const outcome = await uploadImportFile(actor, { name: `f-${hex()}.csv`, size: body.length, content: once(body) }, db);
  if (outcome.status !== "ok") throw new Error(JSON.stringify(outcome));
  return outcome.summary.batchId;
}

const HEAD = "Task,Client,Project,Assignee,Status,Due date,Priority,Tags";
const MAPPING = ["title", "client", "project", "owner", "status", "dueDate", "priority", "tags"];
const input = (mapping: string[] = MAPPING, extra: Record<string, unknown> = {}) => ({
  mapping,
  dateOrder: null,
  fixes: [],
  ...extra,
});

function screenOf(read: MappingRead) {
  if (read.status !== "ok") throw new Error(`expected ok: ${read.status}`);
  return read.screen;
}
async function previewOf(w: World, actor: WorkActor, batch: string, body = input(), query = {}): Promise<Preview> {
  const read = await previewImport(actor, batch, body, query, db);
  if (read.status !== "ok" || !read.preview) throw new Error(`expected a preview: ${JSON.stringify(read)}`);
  return read.preview;
}

const counts = async (workspaceId: string) => ({
  tasks: await db.task.count({ where: { workspaceId } }),
  batches: await db.importBatch.count({ where: { workspaceId } }),
  skipped: await db.importRow.count({ where: { workspaceId, status: "SKIPPED" } }),
});

describe("opening the step", () => {
  it("suggests the mapping from the headers, with examples, and previews the rows", async () => {
    const w = await world();
    const batch = await upload(w.admin, [
      "Task,Client,Project,Assignee,Status,Due date,Priority,Tags,Notes",
      `First ${w.id},${w.north.name},${w.email.name},${w.neha.membershipId ? `Neha ${w.id}` : ""},Not started,2027-01-15,High,"a, b",hello`,
    ]);
    const screen = screenOf(await openImportMapping(w.admin, batch, db));
    expect(screen.batch).toMatchObject({ id: batch, rowCount: 1, columnCount: 9 });
    expect(screen.batch.examples[0]).toBe(`First ${w.id}`);
    expect(screen.mapping).toEqual([...MAPPING, ""]);
    expect(screen.saved).toBe(false);
    expect(screen.limitedTo).toBeNull();
    expect(screen.preview?.summary).toEqual({ rows: 1, ready: 1, flagged: 0, warnings: 0 });
    expect(screen.preview?.rows[0].shown).toMatchObject({ client: w.north.name, project: w.email.name, owner: `Neha ${w.id}`, status: "Not started", dueDate: "15 Jan 2027", priority: "High", tags: "a, b" });
    // The options for "Use instead" are this workspace's.
    expect(screen.options.clients.map((c) => c.name)).toContain(w.north.name);
    expect(screen.options.clients.map((c) => c.name)).not.toContain(w.foreign.name);
    expect(screen.options.statuses.map((s) => s.name)).toContain("In progress");
  });

  it("opens nothing that is not here: an unknown id, another workspace's batch, no id", async () => {
    const w = await world();
    const theirs = await upload(w.other, [HEAD, "x,,,,,,,"]);
    for (const id of ["not-a-batch", theirs, undefined, 5, null]) {
      expect(await openImportMapping(w.admin, id, db)).toEqual({ status: "not-found" });
      expect(await previewImport(w.admin, id, input(), {}, db)).toEqual({ status: "not-found" });
      expect(await saveImportMapping(w.admin, id, input(), db)).toEqual({ status: "not-found" });
    }
    expect((await counts(w.workspaceId)).batches).toBe(0);
  });
});

describe("rows are checked against the real workspace", () => {
  it("flags unknown clients, people, statuses, projects, priorities and dates, and counts them", async () => {
    const w = await world();
    const batch = await upload(w.admin, [
      HEAD,
      `Good ${w.id},${w.north.name},${w.email.name},Neha ${w.id},In progress,2027-01-15,High,x`,
      `Typo ${w.id},Northwnd ${w.id},,,,,,`,
      `Person ${w.id},,,Sam ${w.id},,,,`,
      `Status ${w.id},,,,Pending ${w.id},,,`,
      `Project ${w.id},${w.north.name},Nope ${w.id},,,,,`,
      `Date ${w.id},,,,,31/02/2027,,`,
      `Prio ${w.id},,,,,,Critical,`,
      `,${w.north.name},,,,,,`,
      `Foreign ${w.id},${w.foreign.name},,,,,,`,
      `Long ${"x".repeat(201)},,,,,,,`,
    ]);
    const preview = await previewOf(w, w.admin, batch);
    expect(preview.summary).toEqual({ rows: 10, ready: 2, flagged: 8, warnings: 1 });
    const text = (n: number) => preview.rows.find((r) => r.rowNumber === n)!.problems.map((p) => p.text).join(" | ");
    expect(text(1)).toBe("");
    expect(text(2)).toBe(`Unknown client "Northwnd ${w.id}". Closest: ${w.north.name}.`);
    expect(text(3)).toBe(`Unknown person "Sam ${w.id}". Not a member of this workspace.`);
    expect(text(4)).toContain(`Unknown status "Pending ${w.id}". Your statuses: Not started, In progress`);
    expect(text(5).startsWith(`Unknown project "Nope ${w.id}" for ${w.north.name}.`)).toBe(true);
    expect(text(6)).toBe('Invalid date "31/02/2027". There is no 31 February.');
    expect(text(7)).toContain('Priority "Critical" is not recognised, so Medium is used.');
    expect(text(8)).toBe("Missing title. Every task needs one.");
    // Another workspace's client is just unknown here.
    expect(text(9).startsWith(`Unknown client "${w.foreign.name}".`)).toBe(true);
    expect(text(10)).toMatch(/^Title is 206 characters\. Use 200 or fewer\.$/);
    expect(preview.groups.map((g) => `${g.kind}:${g.value}`).sort()).toEqual(
      [`client:Northwnd ${w.id}`, `client:${w.foreign.name}`, `person:Sam ${w.id}`, `status:Pending ${w.id}`].sort(),
    );
    expect(preview.commonest).toBeNull();
    expect((await counts(w.workspaceId)).tasks).toBe(0);
  });

  it("does not see a person who is deactivated or a client user as an owner", async () => {
    const w = await world();
    const gone = await person(w.workspaceId, "MEMBER", `Gone ${w.id}`);
    await db.membership.update({ where: { id: gone.membershipId }, data: { deactivatedAt: new Date() } });
    const batch = await upload(w.admin, ["Task,Assignee", `a ${w.id},Gone ${w.id}`, `b ${w.id},C ${w.id}`]);
    const preview = await previewOf(w, w.admin, batch, input(["title", "owner"]));
    expect(preview.summary.flagged).toBe(2);
    expect(preview.rows.every((r) => r.problems[0].text.startsWith("Unknown person"))).toBe(true);
  });

  it("applies the person's fixes, but only to records of this workspace", async () => {
    const w = await world();
    const batch = await upload(w.admin, ["Task,Client", `a ${w.id},Northwnd ${w.id}`, `b ${w.id},${w.foreign.name}`]);
    const fixes = [
      { field: "client", value: `Northwnd ${w.id}`, id: w.north.id },
      { field: "client", value: w.foreign.name, id: w.foreign.id },
    ];
    const preview = await previewOf(w, w.admin, batch, input(["title", "client"], { fixes }));
    expect(preview.summary).toEqual({ rows: 2, ready: 1, flagged: 1, warnings: 0 });
    expect(preview.rows[0].shown.client).toBe(w.north.name);
    expect(preview.rows[1].problems[0].text).toContain("Unknown client");
  });

  it("reads ambiguous dates by the order chosen, and says they are ambiguous", async () => {
    const w = await world();
    const batch = await upload(w.admin, ["Task,Due", `a ${w.id},03/04/2027`]);
    const dmy = await previewOf(w, w.admin, batch, input(["title", "dueDate"]));
    expect(dmy.ambiguous).toEqual({ example: "03/04/2027", fields: ["dueDate"] });
    expect(dmy.rows[0].shown.dueDate).toBe("03 Apr 2027");
    const mdy = await previewOf(w, w.admin, batch, input(["title", "dueDate"], { dateOrder: "mdy" }));
    expect(mdy.rows[0].shown.dueDate).toBe("04 Mar 2027");
  });

  it("says every row is flagged, and why, when none can be imported", async () => {
    const w = await world();
    const batch = await upload(w.admin, ["Task,Client", `a ${w.id},Nope ${w.id}`, `b ${w.id},Nada ${w.id}`]);
    const preview = await previewOf(w, w.admin, batch, input(["title", "client"]));
    expect(preview.summary).toMatchObject({ ready: 0, flagged: 2 });
    expect(preview.commonest?.code).toBe("client-unknown");
  });

  it("pages the preview by 50 and filters before paging", async () => {
    const w = await world();
    const lines = ["Task,Client"];
    for (let i = 1; i <= 120; i += 1) lines.push(`T${i} ${w.id},${i % 4 === 0 ? `Nope${i}` : w.north.name}`);
    const batch = await upload(w.admin, lines);
    const body = input(["title", "client"]);
    const first = await previewOf(w, w.admin, batch, body, { page: 1 });
    expect(first).toMatchObject({ page: 1, pages: 3 });
    expect(first.rows).toHaveLength(50);
    expect(first.rows[0].rowNumber).toBe(1);
    const second = await previewOf(w, w.admin, batch, body, { page: 2 });
    expect(second.rows[0].rowNumber).toBe(51);
    const last = await previewOf(w, w.admin, batch, body, { page: 99 });
    expect(last).toMatchObject({ page: 3 });
    expect(last.rows).toHaveLength(20);
    const flagged = await previewOf(w, w.admin, batch, body, { filter: "flagged" });
    expect(flagged).toMatchObject({ pages: 1 });
    expect(flagged.rows).toHaveLength(30);
    expect(flagged.rows.every((r) => r.state === "flagged")).toBe(true);
    // Counts do not depend on the filter.
    expect(flagged.summary).toEqual({ rows: 120, ready: 90, flagged: 30, warnings: 0 });
    expect((await previewOf(w, w.admin, batch, body, { filter: "bogus", page: "x" })).rows).toHaveLength(50);
  });
});

describe("a Manager", () => {
  it("is told their clients, and rows for any other client are flagged without leaking its name", async () => {
    const w = await world();
    const batch = await upload(w.manager, [
      "Task,Client,Assignee",
      `mine ${w.id},${w.north.name},`,
      `also ${w.id},${w.blue.name},`,
      `theirs ${w.id},${w.lumen.name},`,
      `typo ${w.id},Lumen ${w.id.slice(0, 12)},`,
      `none ${w.id},,`,
    ]);
    const screen = screenOf(await openImportMapping(w.manager, batch, db));
    expect(screen.limitedTo?.sort()).toEqual([w.north.name, w.blue.name].sort());
    expect(screen.options.clients.map((c) => c.name).sort()).toEqual([w.north.name, w.blue.name].sort());
    const preview = screen.preview!;
    expect(preview.summary).toEqual({ rows: 5, ready: 2, flagged: 3, warnings: 0 });
    const text = (n: number) => preview.rows.find((r) => r.rowNumber === n)!.problems[0].text;
    expect(text(3)).toBe("Not assigned to you. Ask an Admin to import this client.");
    expect(text(4)).toBe(`Unknown client "Lumen ${w.id.slice(0, 12)}".`);
    expect(text(5)).toContain("A client is required");
    // The Admin may use every client, so only the misspelt name is flagged.
    expect((await previewOf(w, w.admin, batch, input(["title", "client", "owner"]))).summary.flagged).toBe(1);
  });

  it("cannot give a task to a Manager who is not assigned to its client", async () => {
    const w = await world();
    const batch = await upload(w.admin, ["Task,Client,Assignee", `a ${w.id},${w.lumen.name},Karan ${w.id}`, `b ${w.id},${w.north.name},Karan ${w.id}`]);
    const preview = await previewOf(w, w.admin, batch, input(["title", "client", "owner"]));
    expect(preview.rows[0].problems[0].text).toContain("can only own tasks for their assigned clients");
    expect(preview.rows[1].problems).toEqual([]);
  });
});

describe("who may map", () => {
  it("lets an Admin and a Manager, and denies everyone else every call without a write", async () => {
    const w = await world();
    const batch = await upload(w.admin, [HEAD, `a ${w.id},,,,,,,`]);
    const before = await counts(w.workspaceId);
    for (const actor of [w.member, w.guest, w.client]) {
      expect(await openImportMapping(actor, batch, db), actor.role).toEqual({ status: "denied" });
      expect(await previewImport(actor, batch, input(), {}, db), actor.role).toEqual({ status: "denied" });
      expect(await saveImportMapping(actor, batch, input(), db), actor.role).toEqual({ status: "denied" });
    }
    expect(await counts(w.workspaceId)).toEqual(before);
    expect((await db.importBatch.findFirstOrThrow({ where: { id: batch } })).status).toBe("UPLOADED");
    expect((await openImportMapping(w.admin, batch, db)).status).toBe("ok");
    // A Manager maps their own file; an Admin may take it over (E11 S90).
    const theirs = await upload(w.manager, [HEAD, `m ${w.id},,,,,,,`]);
    expect((await openImportMapping(w.manager, theirs, db)).status).toBe("ok");
    expect((await openImportMapping(w.admin, theirs, db)).status).toBe("ok");
  });

  it("keeps a file to its uploader: a Manager cannot open, preview, save or read the Admin's (E11 S90)", async () => {
    const w = await world();
    const batch = await upload(w.admin, [HEAD, `secret ${w.id},,,,,,,`]);
    const before = await counts(w.workspaceId);
    expect(await openImportMapping(w.manager, batch, db)).toEqual({ status: "not-found" });
    expect(await previewImport(w.manager, batch, input(), {}, db)).toEqual({ status: "not-found" });
    expect(await saveImportMapping(w.manager, batch, input(), db)).toEqual({ status: "not-found" });
    expect(await counts(w.workspaceId)).toEqual(before);
    expect((await db.importBatch.findFirstOrThrow({ where: { id: batch } })).status).toBe("UPLOADED");
  });
});

describe("saving", () => {
  it("keeps the mapping, marks the batch MAPPED, stores each row's reason, and creates no task", async () => {
    const w = await world();
    // Unlike every real name here, so that no "Closest" is added.
    const nope = `Zq ${hex()}`;
    const batch = await upload(w.admin, [
      HEAD,
      `Good ${w.id},${w.north.name},,,,,,`,
      `Bad ${w.id},${nope},,,,,,`,
      `Prio ${w.id},${w.north.name},,,,,Critical,`,
      `Bad2 ${w.id},${nope},,,,,,`,
    ]);
    const body = input(MAPPING, { dateOrder: "mdy", fixes: [{ field: "status", value: "ignored", id: w.north.id }] });
    const saved = await saveImportMapping(w.admin, batch, body, db);
    expect(saved).toEqual({ status: "ok", summary: { rows: 4, ready: 2, flagged: 2, warnings: 1 } });
    const row = await db.importBatch.findFirstOrThrow({ where: { id: batch } });
    expect(row).toMatchObject({
      status: "MAPPED",
      mapping: MAPPING,
      dateOrder: "mdy",
      fixes: [`status\tignored\t${w.north.id}`],
    });
    expect(row.mappedAt).toBeInstanceOf(Date);
    const rows = await db.importRow.findMany({ where: { batchId: batch }, orderBy: { rowNumber: "asc" } });
    expect(rows.map((r) => [r.status, r.reason])).toEqual([
      ["PENDING", null],
      ["SKIPPED", `Unknown client "${nope}".`],
      ["PENDING", 'Priority "Critical" is not recognised, so Medium is used. The row is still imported.'],
      ["SKIPPED", `Unknown client "${nope}".`],
    ]);
    expect(rows.every((r) => r.taskId === null)).toBe(true);
    expect((await counts(w.workspaceId)).tasks).toBe(0);
  });

  it("can be saved again, and the saved choices come back when the step reopens", async () => {
    const w = await world();
    const batch = await upload(w.admin, [HEAD, `a ${w.id},${w.north.name},,,,,,`, `b ${w.id},Nope ${w.id},,,,,,`]);
    expect((await saveImportMapping(w.admin, batch, input(MAPPING), db)).status).toBe("ok");
    const fixes = [{ field: "client", value: `nope ${w.id}`, id: w.blue.id }];
    const again = await saveImportMapping(w.admin, batch, input(["title", "client", "", "", "", "", "", ""], { fixes }), db);
    expect(again).toEqual({ status: "ok", summary: { rows: 2, ready: 2, flagged: 0, warnings: 0 } });
    const rows = await db.importRow.findMany({ where: { batchId: batch } });
    expect(rows.every((r) => r.status === "PENDING" && r.reason === null)).toBe(true);
    const screen = screenOf(await openImportMapping(w.admin, batch, db));
    expect(screen).toMatchObject({ saved: true, mapping: ["title", "client", "", "", "", "", "", ""] });
    expect(screen.fixes).toEqual(fixes);
  });

  it("refuses a mapping that cannot be used, and stores nothing", async () => {
    const w = await world();
    const batch = await upload(w.admin, [HEAD, `a ${w.id},Nope ${w.id},,,,,,`]);
    const refused = async (body: unknown) => saveImportMapping(w.admin, batch, body, db);
    expect(await refused(input(["", "client", "", "", "", "", "", ""]))).toEqual({ status: "invalid", reason: "title" });
    expect(await refused(input(["title", "title", "", "", "", "", "", ""]))).toEqual({ status: "invalid", reason: "duplicate" });
    expect(await refused(input(["title", "client", "", "", "", "", "", ""]))).toEqual({ status: "invalid", reason: "none-ready" });
    expect(await refused({ mapping: ["title"] })).toEqual({ status: "invalid", reason: "malformed" });
    expect(await refused(input(["title", "bogus", "", "", "", "", "", ""]))).toEqual({ status: "invalid", reason: "malformed" });
    const row = await db.importBatch.findFirstOrThrow({ where: { id: batch } });
    expect(row.status).toBe("UPLOADED");
    expect(row.mapping).toEqual([]);
    expect(await db.importRow.count({ where: { batchId: batch, NOT: { status: "PENDING" } } })).toBe(0);
    // The preview says the same without writing.
    expect(await previewImport(w.admin, batch, input(["", "client", "", "", "", "", "", ""]), {}, db)).toMatchObject({
      status: "ok",
      preview: null,
      problems: { titleMissing: true },
    });
    expect(await previewImport(w.admin, batch, { mapping: [] }, {}, db)).toEqual({ status: "invalid" });
  });

  it("refuses a batch that has been run, and keeps its rows as they were", async () => {
    const w = await world();
    for (const status of ["RUNNING", "DONE"] as const) {
      const batch = await upload(w.admin, [HEAD, `a ${w.id},,,,,,,`]);
      await db.importBatch.update({ where: { id: batch }, data: { status } });
      expect(await openImportMapping(w.admin, batch, db)).toMatchObject({ status: "stale", batchStatus: status });
      expect((await previewImport(w.admin, batch, input(), {}, db)).status).toBe("stale");
      expect(await saveImportMapping(w.admin, batch, input(), db)).toEqual({ status: "stale" });
      expect((await db.importBatch.findFirstOrThrow({ where: { id: batch } })).mapping).toEqual([]);
    }
  });

  it("is refused when the role was lowered since the page loaded, and writes nothing", async () => {
    const w = await world();
    const batch = await upload(w.manager, [HEAD, `a ${w.id},${w.north.name},,,,,,`]);
    await db.membership.update({ where: { id: w.manager.membershipId }, data: { role: "MEMBER" } });
    // The actor is what the session said; the database says otherwise.
    expect(await saveImportMapping(w.manager, batch, input(), db)).toEqual({ status: "denied" });
    expect((await db.importBatch.findFirstOrThrow({ where: { id: batch } })).status).toBe("UPLOADED");
  });

  it("is refused for a deactivated person", async () => {
    const w = await world();
    const batch = await upload(w.manager, [HEAD, `a ${w.id},${w.north.name},,,,,,`]);
    await db.membership.update({ where: { id: w.manager.membershipId }, data: { deactivatedAt: new Date() } });
    expect(await saveImportMapping(w.manager, batch, input(), db)).toEqual({ status: "denied" });
  });

  it("a Manager's saved rows for other clients are SKIPPED with the reason", async () => {
    const w = await world();
    const batch = await upload(w.manager, [`Task,Client`, `a ${w.id},${w.north.name}`, `b ${w.id},${w.lumen.name}`]);
    const saved = await saveImportMapping(w.manager, batch, input(["title", "client"]), db);
    expect(saved).toEqual({ status: "ok", summary: { rows: 2, ready: 1, flagged: 1, warnings: 0 } });
    const rows = await db.importRow.findMany({ where: { batchId: batch }, orderBy: { rowNumber: "asc" } });
    expect(rows.map((r) => r.status)).toEqual(["PENDING", "SKIPPED"]);
    expect(rows[1].reason).toBe("Not assigned to you. Ask an Admin to import this client.");
  });

  it("does not touch another workspace's batch of the same shape", async () => {
    const w = await world();
    const theirs = await upload(w.other, ["Task", `x ${w.id}`]);
    const mine = await upload(w.admin, ["Task", `y ${w.id}`]);
    expect((await saveImportMapping(w.admin, mine, input(["title"]), db)).status).toBe("ok");
    expect((await db.importBatch.findFirstOrThrow({ where: { id: theirs } })).status).toBe("UPLOADED");
    expect(await db.importRow.count({ where: { batchId: theirs, NOT: { status: "PENDING" } } })).toBe(0);
  });
});
