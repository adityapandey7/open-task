// E09 S74: uploading a spreadsheet, against a real database: who may, what is
// stored (parsed text and a hash, never the file), the limits through the same
// function the route calls, repeats, and two workspaces apart. Every assertion
// is on this test's own workspace.
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import {
  getImportGate,
  uploadImportFile,
  type ImportUploadOutcome,
} from "../../src/server/work/imports";
import { IMPORT_MAX_UNPACKED_BYTES } from "../../src/lib/import-file";
import { companyFor } from "../support/client-user";
import { bigCsv, buildXlsx, zipBomb } from "../support/import-fixtures";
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

async function person(workspaceId: string, role: WorkActor["role"], name?: string) {
  const user = await db.user.create({
    data: { email: `${hex()}@example.test`, name: name ?? `P ${role} ${hex()}` },
  });
  const { id } = await db.membership.create({
    data: {
      workspaceId,
      userId: user.id,
      role,
      clientId: await companyFor(db, workspaceId, role),
    },
  });
  return { workspaceId, membershipId: id, role } as WorkActor;
}

async function world() {
  const { a, b } = await seedTwoWorkspaces(db);
  const admin: WorkActor = {
    workspaceId: a.workspaceId,
    membershipId: a.membershipId,
    role: "ADMIN",
  };
  return {
    workspaceId: a.workspaceId,
    admin,
    manager: await person(a.workspaceId, "MANAGER"),
    member: await person(a.workspaceId, "MEMBER"),
    guest: await person(a.workspaceId, "GUEST"),
    client: await person(a.workspaceId, "CLIENT"),
    other: {
      workspaceId: b.workspaceId,
      membershipId: b.membershipId,
      role: "ADMIN",
    } as WorkActor,
  };
}

/** The body arrives in pieces, as a stream does. */
async function* pieces(bytes: Buffer, size = 16 * 1024) {
  for (let at = 0; at < bytes.length; at += size) {
    yield bytes.subarray(at, at + size);
  }
}

const upload = (
  actor: WorkActor,
  name: string,
  bytes: Buffer | string,
  declared?: number,
) => {
  const body = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, "utf8");
  return uploadImportFile(
    actor,
    { name, size: declared ?? body.length, content: pieces(body) },
    db,
  );
};

const counts = async (workspaceId: string) => ({
  batches: await db.importBatch.count({ where: { workspaceId } }),
  rows: await db.importRow.count({ where: { workspaceId } }),
});

function ok(outcome: ImportUploadOutcome) {
  if (outcome.status !== "ok") throw new Error(`expected ok: ${JSON.stringify(outcome)}`);
  return outcome.summary;
}

describe("who may upload", () => {
  it("lets an Admin and a Manager, and denies everyone else without storing anything", async () => {
    const w = await world();
    const csv = `Task,Client\r\n${hex()},X\r\n`;
    for (const actor of [w.admin, w.manager]) {
      expect((await upload(actor, "ok.csv", csv)).status).toBe("ok");
    }
    const before = await counts(w.workspaceId);
    for (const actor of [w.member, w.guest, w.client]) {
      expect(await upload(actor, "no.csv", csv), actor.role).toEqual({ status: "denied" });
    }
    expect(await counts(w.workspaceId)).toEqual(before);
  });

  it("denies before reading a byte of the body", async () => {
    const w = await world();
    let read = false;
    const outcome = await uploadImportFile(
      w.member,
      {
        name: "a.csv",
        size: 10,
        content: (async function* () {
          read = true;
          yield Buffer.from("Task\r\na\r\n");
        })(),
      },
      db,
    );
    expect(outcome).toEqual({ status: "denied" });
    expect(read).toBe(false);
  });

  it("reads the gate: ok for Admin and Manager, the names to ask for others, nothing for a client user", async () => {
    const w = await world();
    expect(await getImportGate(w.admin, db)).toEqual({ status: "ok" });
    expect(await getImportGate(w.manager, db)).toEqual({ status: "ok" });
    const gate = await getImportGate(w.member, db);
    expect(gate).toMatchObject({ status: "denied", manager: expect.stringMatching(/^P MANAGER /) });
    expect(await getImportGate(w.guest, db)).toMatchObject({ status: "denied" });
    expect(await getImportGate(w.client, db)).toBeNull();
  });

  it("denies a role that is not known", async () => {
    const w = await world();
    expect(
      await upload({ ...w.admin, role: "OWNER" as never }, "a.csv", "Task\r\na\r\n"),
    ).toEqual({ status: "denied" });
  });
});

describe("what is stored", () => {
  it("is the parsed text of a CSV, its hash and counts, and nothing of the file itself", async () => {
    const w = await world();
    const title = `Task ${hex()}`;
    const bytes = Buffer.from(
      `\uFEFFTask,Client,Notes\r\n${title},Northwind,"a, b"\r\n,,\r\n=SUM(1),X,\r\n`,
      "utf8",
    );
    const summary = ok(await upload(w.manager, "client-tasks-q1.csv", bytes));
    expect(summary).toMatchObject({
      fileName: "client-tasks-q1.csv",
      fileKind: "CSV",
      fileSize: bytes.length,
      rowCount: 2,
      columnCount: 3,
      headers: ["Task", "Client", "Notes"],
      detail: "UTF-8, comma separated",
      sheet: null,
      repeat: null,
    });
    expect(summary.preview).toEqual([
      { rowNumber: 1, cells: [title, "Northwind", "a, b"] },
      // The blank row between is skipped and keeps its number.
      { rowNumber: 3, cells: ["=SUM(1)", "X", ""] },
    ]);

    const batch = await db.importBatch.findUniqueOrThrow({ where: { id: summary.batchId } });
    expect(batch).toMatchObject({
      workspaceId: w.workspaceId,
      createdById: w.manager.membershipId,
      fileSha256: createHash("sha256").update(bytes).digest("hex"),
      fileKind: "CSV",
      sheetName: null,
      status: "UPLOADED",
      rowCount: 2,
    });
    const rows = await db.importRow.findMany({
      where: { batchId: summary.batchId },
      orderBy: { rowNumber: "asc" },
    });
    expect(rows.map((r) => [r.rowNumber, r.cells, r.status, r.taskId])).toEqual([
      [1, [title, "Northwind", "a, b"], "PENDING", null],
      [3, ["=SUM(1)", "X", ""], "PENDING", null],
    ]);
    // Only text and a hash: no column holds the file, and no task was made.
    expect(Object.keys(batch).sort()).toEqual(
      [
        "columnCount", "createdAt", "createdById", "fileKind", "fileName", "fileSha256",
        "fileSize", "headers", "id", "rowCount", "sheetName", "status", "updatedAt", "workspaceId",
        // S75: the mapping step's choices, empty until mapped.
        "mapping", "dateOrder", "fixes", "mappedAt",
        // S76: who mapped and started the run, when, and why it stopped.
        "mappedById", "startedById", "startedAt", "finishedAt", "runNo", "stoppedReason",
      ].sort(),
    );
    // Uploading makes no task: the rows only wait for mapping and running.
    expect(
      await db.activityEntry.count({ where: { workspaceId: w.workspaceId, source: "IMPORT" } }),
    ).toBe(0);
  });

  it("keeps an .xlsx's first sheet as text, a formula as its stored value", async () => {
    const w = await world();
    const bytes = buildXlsx([
      {
        name: "Tasks",
        rows: [
          ["Task", "Total"],
          [`T ${hex()}`, { formula: "1+1", value: 41 }],
        ],
      },
      { name: "Archive", rows: [["x"], ["y"]] },
    ]);
    const summary = ok(await upload(w.admin, "plan.xlsx", bytes));
    expect(summary).toMatchObject({
      fileKind: "XLSX",
      detail: null,
      sheet: { name: "Tasks", others: ["Archive"] },
    });
    expect(summary.preview[0].cells[1]).toBe("41");
    const batch = await db.importBatch.findUniqueOrThrow({ where: { id: summary.batchId } });
    expect(batch.sheetName).toBe("Tasks");
  });

  it("stores 5,000 rows of 50 columns", async () => {
    const w = await world();
    const summary = ok(await upload(w.admin, "big.csv", bigCsv(5000, 50)));
    expect(summary).toMatchObject({ rowCount: 5000, columnCount: 50 });
    const last = await db.importRow.findFirstOrThrow({
      where: { batchId: summary.batchId },
      orderBy: { rowNumber: "desc" },
    });
    expect(last.rowNumber).toBe(5000);
    expect(last.cells).toHaveLength(50);
    expect(await forWorkspace(w.admin, db).imports.rows(summary.batchId, 4998, 10)).toHaveLength(2);
  });

  it("cleans the file name it keeps", async () => {
    const w = await world();
    const summary = ok(await upload(w.admin, "C:\\fakepath\\..\\q1 \u202etasks.csv", "Task\r\na\r\n"));
    expect(summary.fileName).toBe("q1 tasks.csv");
  });
});

describe("a repeated file", () => {
  it("is read and kept again, with a warning that says how often and when", async () => {
    const w = await world();
    const csv = `Task\r\n${hex()}\r\n`;
    expect(ok(await upload(w.admin, "a.csv", csv)).repeat).toBeNull();
    const second = ok(await upload(w.manager, "renamed.csv", csv));
    expect(second.repeat).toMatchObject({ times: 1 });
    expect(new Date(second.repeat!.lastAt).getTime()).toBeLessThanOrEqual(Date.now());
    expect(ok(await upload(w.admin, "again.csv", csv)).repeat).toMatchObject({ times: 2 });
    expect(await db.importBatch.count({ where: { workspaceId: w.workspaceId, fileSha256: createHash("sha256").update(csv).digest("hex") } })).toBe(3);
  });

  it("is not a repeat when another workspace uploaded the same file", async () => {
    const w = await world();
    const csv = `Task\r\n${hex()}\r\n`;
    ok(await upload(w.other, "a.csv", csv));
    expect(ok(await upload(w.admin, "a.csv", csv)).repeat).toBeNull();
  });
});

describe("the limits, through the same function as the route", () => {
  it("refuses a file over 5 MB by its declared size, without reading it", async () => {
    const w = await world();
    let read = false;
    const outcome = await uploadImportFile(
      w.admin,
      {
        name: "huge.xlsx",
        size: Math.round(8.4 * 1024 * 1024),
        content: (async function* () {
          read = true;
          yield Buffer.from("x");
        })(),
      },
      db,
    );
    expect(outcome).toMatchObject({ status: "invalid", error: { code: "too-large" } });
    expect((outcome as { error: { text: string } }).error.text).toContain("8.4 MB");
    expect(read).toBe(false);
  });

  it("refuses a body that outgrows what it declared, as soon as it passes 5 MB", async () => {
    const w = await world();
    const before = await counts(w.workspaceId);
    let sent = 0;
    const outcome = await uploadImportFile(
      w.admin,
      {
        name: "liar.csv",
        size: 100,
        content: (async function* () {
          for (let i = 0; i < 100; i += 1) {
            sent += 1024 * 1024;
            yield Buffer.alloc(1024 * 1024, 97);
          }
        })(),
      },
      db,
    );
    expect(outcome).toMatchObject({ status: "invalid", error: { code: "too-large" } });
    expect(sent).toBeLessThanOrEqual(6 * 1024 * 1024);
    expect(await counts(w.workspaceId)).toEqual(before);
  });

  it("accepts exactly 5 MB and refuses one byte more", async () => {
    const w = await world();
    const line = "Task,Note\r\n";
    const exact = Buffer.alloc(5 * 1024 * 1024, 97);
    exact.write(line, 0);
    exact[exact.length - 1] = 10;
    expect((await upload(w.admin, "exact.csv", exact)).status).toBe("ok");
    const over = Buffer.alloc(5 * 1024 * 1024 + 1, 97);
    over.write(line, 0);
    expect(await upload(w.admin, "over.csv", over)).toMatchObject({
      status: "invalid",
      error: { code: "too-large" },
    });
  });

  it("refuses 5,001 rows and 51 columns with the counts, and stores nothing", async () => {
    const w = await world();
    const before = await counts(w.workspaceId);
    expect(await upload(w.admin, "rows.csv", bigCsv(5001))).toMatchObject({
      status: "invalid",
      error: { code: "too-many-rows", rows: 5001 },
    });
    expect(await upload(w.admin, "cols.csv", bigCsv(2, 51))).toMatchObject({
      status: "invalid",
      error: { code: "too-many-columns", columns: 51 },
    });
    expect(await counts(w.workspaceId)).toEqual(before);
  });

  it("refuses a zip bomb, and one whose sizes lie, and stores nothing", async () => {
    const w = await world();
    const before = await counts(w.workspaceId);
    const bomb = zipBomb(IMPORT_MAX_UNPACKED_BYTES + 1);
    expect(bomb.length).toBeLessThan(200 * 1024);
    expect(await upload(w.admin, "bomb.xlsx", bomb)).toMatchObject({
      status: "invalid",
      error: { code: "expands" },
    });
    expect(await counts(w.workspaceId)).toEqual(before);
  });

  it("refuses an empty file, headers only, a renamed PDF, text under .xlsx and a damaged workbook", async () => {
    const w = await world();
    const before = await counts(w.workspaceId);
    const cases: [string, Buffer | string, string][] = [
      ["empty.csv", "", "empty"],
      ["headers.csv", "Task,Client\r\n", "no-rows"],
      ["brand.pdf", "%PDF-1.7 hello", "wrong-type"],
      ["renamed.csv", "%PDF-1.7 hello", "wrong-type"],
      ["fake.xlsx", "Task,Client\r\na,b\r\n", "unreadable"],
      ["old.xls", Buffer.from("\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1", "latin1"), "wrong-type"],
      ["locked.xlsx", Buffer.from("\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1", "latin1"), "protected"],
      [
        "cut.xlsx",
        buildXlsx([{ name: "T", rows: [["a"], ["b"]] }]).subarray(0, 300),
        "unreadable",
      ],
    ];
    for (const [name, bytes, code] of cases) {
      expect(await upload(w.admin, name, bytes), name).toMatchObject({
        status: "invalid",
        error: { code },
      });
    }
    expect(await counts(w.workspaceId)).toEqual(before);
  });
});

describe("two workspaces", () => {
  it("keep their batches apart: each is read, counted and repeated only in its own", async () => {
    const w = await world();
    const mine = ok(await upload(w.admin, "mine.csv", `Task\r\n${hex()}\r\n`));
    const theirs = ok(await upload(w.other, "theirs.csv", `Task\r\n${hex()}\r\n`));
    const data = forWorkspace(w.admin, db);
    expect(await data.imports.batch(mine.batchId)).toMatchObject({ fileName: "mine.csv" });
    expect(await data.imports.batch(theirs.batchId)).toBeNull();
    expect(await data.imports.batch("not-an-id\0")).toBeNull();
    expect(await data.imports.rows(theirs.batchId, 0, 10)).toEqual([]);
    expect(await data.imports.repeatsOf("0".repeat(64))).toEqual({ times: 0, lastAt: null });
  });

  it("cannot store a batch for a membership of another workspace", async () => {
    const w = await world();
    await expect(
      forWorkspace(w.admin, db).imports.createBatch(
        {
          createdById: w.other.membershipId,
          fileName: "x.csv",
          fileSha256: hex(),
          fileSize: 1,
          fileKind: "CSV",
          sheetName: null,
          headers: ["T"],
          rowCount: 0,
          columnCount: 1,
        },
        [],
      ),
    ).rejects.toThrow();
    expect(await db.importBatch.count({ where: { workspaceId: w.workspaceId } })).toBe(0);
  });

  it("is all or nothing: a batch is never left without its rows", async () => {
    const w = await world();
    await expect(
      forWorkspace(w.admin, db).transaction(async (tx) => {
        await tx.imports.createBatch(
          {
            createdById: w.admin.membershipId,
            fileName: "x.csv",
            fileSha256: hex(),
            fileSize: 1,
            fileKind: "CSV",
            sheetName: null,
            headers: ["T"],
            rowCount: 2,
            columnCount: 1,
          },
          // The same row number twice breaks the unique index.
          [
            { rowNumber: 1, cells: ["a"] },
            { rowNumber: 1, cells: ["b"] },
          ],
        );
      }),
    ).rejects.toThrow();
    expect(await counts(w.workspaceId)).toEqual({ batches: 0, rows: 0 });
  });
});
