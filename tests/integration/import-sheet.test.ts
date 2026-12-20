// E09 S77: importing from a Google Sheets link, against a real database and a
// fake fetcher (no network): the link is checked before anything is fetched,
// what comes back is read as an uploaded CSV is, nothing is stored on any
// failure, and only Admins and Managers may. Assertions are on each test's own
// workspace.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { IMPORT_MAX_BYTES } from "../../src/lib/import-file";
import { createDbClient } from "../../src/server/db";
import type { SheetFetcher, SheetFetchResult } from "../../src/server/import/sheet-fetcher";
import type { WorkActor } from "../../src/server/work/actor";
import { openImportMapping } from "../../src/server/work/import-mapping";
import { importGoogleSheet } from "../../src/server/work/imports";
import { companyFor } from "../support/client-user";
import { fakeSheetFetcher, sheetCsv } from "../support/fake-sheet-fetcher";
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
const link = (id: string, tail = "/edit?usp=sharing") =>
  `https://docs.google.com/spreadsheets/d/${id}${tail}`;

/** A fetcher that remembers what it was asked and answers as told. */
function spy(answer: SheetFetchResult | ((url: string) => Promise<SheetFetchResult>) = {
  status: "ok",
  bytes: Buffer.from(sheetCsv(148, hex())),
}) {
  const urls: string[] = [];
  const fetcher: SheetFetcher = {
    async fetchCsv(address) {
      urls.push(address);
      return typeof answer === "function" ? answer(address) : answer;
    },
  };
  return { urls, fetcher };
}

async function person(workspaceId: string, role: WorkActor["role"]) {
  const user = await db.user.create({ data: { email: `${hex()}@example.test`, name: role } });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId: await companyFor(db, workspaceId, role) },
  });
  return { workspaceId, membershipId: id, role } as WorkActor;
}

async function world() {
  const { a, b } = await seedTwoWorkspaces(db);
  const admin: WorkActor = { workspaceId: a.workspaceId, membershipId: a.membershipId, role: "ADMIN" };
  return {
    workspaceId: a.workspaceId,
    admin,
    manager: await person(a.workspaceId, "MANAGER"),
    member: await person(a.workspaceId, "MEMBER"),
    guest: await person(a.workspaceId, "GUEST"),
    client: await person(a.workspaceId, "CLIENT"),
    otherAdmin: { workspaceId: b.workspaceId, membershipId: b.membershipId, role: "ADMIN" } as WorkActor,
  };
}

const stored = async (workspaceId: string) => ({
  batches: await db.importBatch.count({ where: { workspaceId } }),
  rows: await db.importRow.count({ where: { workspaceId } }),
  tasks: await db.task.count({ where: { workspaceId } }),
});

describe("a shared sheet", () => {
  it("is read like an uploaded CSV: a batch, its rows, the same mapping step, no task", async () => {
    const w = await world();
    const id = `1${hex()}${hex()}`;
    const { urls, fetcher } = spy({ status: "ok", bytes: Buffer.from(sheetCsv(148, id)) });
    const outcome = await importGoogleSheet(w.admin, link(id), fetcher, db);
    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;
    // The address was built from the id alone.
    expect(urls).toEqual([`https://docs.google.com/spreadsheets/d/${id}/export?format=csv`]);
    expect(outcome.summary).toMatchObject({
      fileName: `Google Sheet ${id}`,
      fileKind: "CSV",
      rowCount: 148,
      columnCount: 8,
      headers: ["Task", "Client", "Project", "Owner", "Status", "Due", "Priority", "Tags"],
      repeat: null,
    });
    expect(outcome.summary.preview).toHaveLength(5);
    expect(await stored(w.workspaceId)).toEqual({ batches: 1, rows: 148, tasks: 0 });
    const batch = await db.importBatch.findFirstOrThrow({ where: { id: outcome.summary.batchId } });
    expect(batch).toMatchObject({
      workspaceId: w.workspaceId,
      createdById: w.admin.membershipId,
      fileName: `Google Sheet ${id}`,
      fileKind: "CSV",
      status: "UPLOADED",
    });
    // The link itself is not kept anywhere on the batch.
    expect(JSON.stringify(batch)).not.toContain("usp=sharing");
    // Step 2 opens it as it opens an upload.
    const mapping = await openImportMapping(w.admin, outcome.summary.batchId, db);
    expect(mapping.status).toBe("ok");
  });

  it("asks for the tab in the link, and only digits get into the address", async () => {
    const w = await world();
    const id = `1${hex()}${hex()}`;
    const { urls, fetcher } = spy();
    await importGoogleSheet(w.admin, link(id, "/edit#gid=777"), fetcher, db);
    expect(urls).toEqual([`https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=777`]);
    const hostile = spy();
    const outcome = await importGoogleSheet(
      w.admin,
      link(id, "/edit?gid=1%26format%3Dxlsx"),
      hostile.fetcher,
      db,
    );
    expect(outcome).toMatchObject({ status: "invalid", error: { code: "bad-gid" } });
    expect(hostile.urls).toEqual([]);
  });

  it("a second read of the same sheet is kept and reported as a repeat", async () => {
    const w = await world();
    const id = `1${hex()}${hex()}`;
    const bytes = Buffer.from(sheetCsv(4, id));
    const { fetcher } = spy({ status: "ok", bytes });
    await importGoogleSheet(w.admin, link(id), fetcher, db);
    const again = await importGoogleSheet(w.admin, link(id), fetcher, db);
    expect(again.status === "ok" && again.summary.repeat?.times).toBe(1);
    expect((await stored(w.workspaceId)).batches).toBe(2);
  });

  it("a Manager may import, and a different workspace sees none of it", async () => {
    const w = await world();
    const id = `1${hex()}${hex()}`;
    const outcome = await importGoogleSheet(w.manager, link(id), spy().fetcher, db);
    expect(outcome.status).toBe("ok");
    expect((await stored(w.workspaceId)).batches).toBe(1);
    expect(await stored(w.otherAdmin.workspaceId)).toEqual({ batches: 0, rows: 0, tasks: 0 });
    const foreign = await openImportMapping(
      w.otherAdmin,
      outcome.status === "ok" ? outcome.summary.batchId : "",
      db,
    );
    expect(foreign.status).toBe("not-found");
  });
});

describe("a link that cannot work: nothing is fetched and nothing is stored", () => {
  const ID = "1BxiMVs0XRA5nFMdKvBdBZjgmUpVa7TvB2q9HwPcEfGh";
  it.each([
    ["", "empty-input"],
    ["my tasks sheet", "not-a-link"],
    ["https://example.com/export/tasks.csv", "not-sheets"],
    [`https://docs.google.com.evil.com/spreadsheets/d/${ID}/edit`, "not-sheets"],
    [`https://user@docs.google.com/spreadsheets/d/${ID}/edit`, "not-sheets"],
    [`https://docs.google.com:8443/spreadsheets/d/${ID}/edit`, "not-sheets"],
    [`http://docs.google.com/spreadsheets/d/${ID}/edit`, "not-sheets"],
    ["https://169.254.169.254/spreadsheets/d/" + ID, "not-sheets"],
    [`https://docs.google.com/document/d/${ID}/edit`, "is-doc"],
    [`https://docs.google.com/spreadsheets/d/${"a".repeat(300)}/edit`, "not-sheets"],
  ])("%s", async (text, code) => {
    const w = await world();
    const { urls, fetcher } = spy();
    const outcome = await importGoogleSheet(w.admin, text, fetcher, db);
    expect(outcome).toMatchObject({ status: "invalid", error: { code } });
    expect(urls).toEqual([]);
    expect(await stored(w.workspaceId)).toEqual({ batches: 0, rows: 0, tasks: 0 });
  });

  it("not text at all", async () => {
    const w = await world();
    const { urls, fetcher } = spy();
    for (const value of [undefined, null, 5, {}, ["x"]]) {
      expect(await importGoogleSheet(w.admin, value, fetcher, db)).toMatchObject({
        status: "invalid",
      });
    }
    expect(urls).toEqual([]);
  });
});

describe("a sheet that cannot be read: an error, nothing stored", () => {
  const ID = "1BxiMVs0XRA5nFMdKvBdBZjgmUpVa7TvB2q9HwPcEfGh";
  const text = (body: string): SheetFetchResult => ({ status: "ok", bytes: Buffer.from(body) });
  it.each<[string, SheetFetchResult, string]>([
    ["private (redirected to sign-in)", { status: "not-shared" }, "private"],
    ["deleted or mistyped", { status: "not-found" }, "not-found"],
    ["no answer in time", { status: "timeout" }, "timeout"],
    ["Google failed", { status: "unavailable" }, "unavailable"],
    ["over the size cap", { status: "too-large", size: 8 * 1024 * 1024 }, "too-large"],
    ["not CSV (a PDF)", { status: "not-csv" }, "unreadable"],
    ["a sign-in page sent as the data", text("<!DOCTYPE html><html><body>Sign in</body></html>"), "private"],
    ["a page that starts with a tag", text("  <html lang=en><head>"), "private"],
    ["binary content", { status: "ok", bytes: Buffer.from([0x54, 0x00, 0x01, 0x02]) }, "unreadable"],
    ["a PDF under CSV", text("%PDF-1.7 hi"), "unreadable"],
    ["a ZIP", { status: "ok", bytes: Buffer.from("PK\x03\x04abcd", "latin1") }, "unreadable"],
    ["nothing in it", text(""), "empty"],
    ["blank cells only", text("\r\n , \r\n"), "empty"],
    ["a header and no rows", text("Task,Client\r\n"), "no-rows"],
    ["too many rows", text(sheetCsv(5_001, "x")), "too-many-rows"],
    [
      "too many columns",
      text(`${Array.from({ length: 51 }, (_, i) => `H${i}`).join(",")}\r\n${"v,".repeat(50)}v\r\n`),
      "too-many-columns",
    ],
    [
      "more bytes than the cap, though the fetcher let it through",
      { status: "ok", bytes: Buffer.alloc(IMPORT_MAX_BYTES + 1, 97) },
      "too-large",
    ],
  ])("%s", async (_name, answer, code) => {
    const w = await world();
    const { urls, fetcher } = spy(answer);
    const outcome = await importGoogleSheet(w.admin, link(ID), fetcher, db);
    expect(outcome).toMatchObject({ status: "invalid", error: { code } });
    expect(urls).toHaveLength(1);
    expect(await stored(w.workspaceId)).toEqual({ batches: 0, rows: 0, tasks: 0 });
  });

  it("gives the real counts", async () => {
    const w = await world();
    const rows = await importGoogleSheet(w.admin, link(ID), spy({ status: "ok", bytes: Buffer.from(sheetCsv(5_001, "x")) }).fetcher, db);
    expect(rows.status === "invalid" && rows.error.text).toContain("5,001 rows");
    expect(rows.status === "invalid" && rows.error.text).toContain("5,000 rows at a time");
    const big = await importGoogleSheet(w.admin, link(ID), spy({ status: "too-large", size: 7.2 * 1024 * 1024 }).fetcher, db);
    expect(big.status === "invalid" && big.error.text).toContain("7.2 MB");
  });

  it("5,000 rows is the most that is kept", async () => {
    const w = await world();
    const outcome = await importGoogleSheet(
      w.admin,
      link(ID),
      spy({ status: "ok", bytes: Buffer.from(sheetCsv(5_000, hex())) }).fetcher,
      db,
    );
    expect(outcome.status).toBe("ok");
    expect((await stored(w.workspaceId)).rows).toBe(5_000);
  });
});

describe("who may", () => {
  it("a Member, a Guest and a Client user are denied before any fetch, and nothing is stored", async () => {
    const w = await world();
    for (const who of [w.member, w.guest, w.client]) {
      const { urls, fetcher } = spy();
      const outcome = await importGoogleSheet(who, link("1" + hex() + hex()), fetcher, db);
      expect(outcome, who.role).toEqual({ status: "denied" });
      expect(urls, who.role).toEqual([]);
    }
    expect(await stored(w.workspaceId)).toEqual({ batches: 0, rows: 0, tasks: 0 });
  });

  it("a Manager whose role was lowered is denied on the next call", async () => {
    const w = await world();
    const lowered = { ...w.manager };
    await db.membership.update({ where: { id: lowered.membershipId }, data: { role: "MEMBER" } });
    // The actor is read fresh on every request; the caller passes the new role.
    const { urls, fetcher } = spy();
    expect(await importGoogleSheet({ ...lowered, role: "MEMBER" }, link("1" + hex() + hex()), fetcher, db)).toEqual({
      status: "denied",
    });
    expect(urls).toEqual([]);
  });
});

describe("the fake the e2e server uses", () => {
  it("answers by the id's first letters, and refuses any other address", async () => {
    const w = await world();
    const id = (prefix: string) => `${prefix}${hex()}${hex()}`;
    const read = (prefix: string) =>
      importGoogleSheet(w.admin, link(id(prefix)), fakeSheetFetcher, db);
    expect(await read("private")).toMatchObject({ error: { code: "private" } });
    expect(await read("missing")).toMatchObject({ error: { code: "not-found" } });
    expect(await read("slow")).toMatchObject({ error: { code: "timeout" } });
    expect(await read("down")).toMatchObject({ error: { code: "unavailable" } });
    expect(await read("huge")).toMatchObject({ error: { code: "too-large" } });
    expect(await read("html")).toMatchObject({ error: { code: "private" } });
    expect(await read("rows")).toMatchObject({ error: { code: "too-many-rows" } });
    expect(await read("wide")).toMatchObject({ error: { code: "too-many-columns" } });
    expect(await read("headeronly")).toMatchObject({ error: { code: "no-rows" } });
    expect(await read("blank")).toMatchObject({ error: { code: "empty" } });
    expect(await read("pdf")).toMatchObject({ error: { code: "unreadable" } });
    expect(await read("sheet")).toMatchObject({ status: "ok" });
    expect((await stored(w.workspaceId)).batches).toBe(1);
  });
});
