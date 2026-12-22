// E02 S108: one person may upload so many files an hour, task files and imports
// together. A refusal stores and reads nothing, and answers what the routes
// already say when something did not work.
import { randomBytes } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, inject, it, vi } from "vitest";
import { UPLOADS_PER_HOUR, UPLOAD_WINDOW_MS } from "../../src/lib/upload-limit";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { localStorage } from "../../src/server/storage";
import type { WorkActor } from "../../src/server/work/actor";
import { removeDeliverable, saveLink, uploadFile } from "../../src/server/work/deliverables";
import { importGoogleSheet, uploadImportFile } from "../../src/server/work/imports";
import { createTask } from "../../src/server/work/tasks";
import { seedTwoWorkspaces } from "../support/isolation";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

// Who is signed in, for the routes.
const state = vi.hoisted(() => ({ actor: null as unknown, fetched: 0 }));
vi.mock("../../src/server/auth/session", () => ({ getActor: async () => state.actor }));
vi.mock("../../src/server/import/sheet-fetcher", () => ({
  sheetFetcher: async () => ({
    fetchCsv: async () => {
      state.fetched += 1;
      return { status: "unavailable" };
    },
  }),
}));

const ORIGIN = "http://app.example.test";
const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "opentask-limit-"));
  vi.stubEnv("DATABASE_URL", url);
  vi.stubEnv("FILE_STORAGE", "local");
  vi.stubEnv("FILE_STORAGE_DIR", directory);
  vi.stubEnv("AUTH_URL", ORIGIN);
  await createMigratedDatabase(url, configured);
});
beforeEach(() => {
  state.actor = null;
  state.fetched = 0;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await db.$disconnect();
  await dropDatabase(url, configured);
  await rm(directory, { recursive: true, force: true });
});

const store = () => localStorage(directory);
const files = async () => (await readdir(directory).catch(() => [])).length;
const FAILED = { status: "failed" };
const PDF = Buffer.from(`%PDF-1.7\n${"x".repeat(100)}`);

function body(bytes: Buffer, name: string) {
  const sent = { name, size: bytes.length, read: false };
  return Object.assign(sent, {
    content: (async function* () {
      sent.read = true;
      yield bytes;
    })(),
  });
}
const pdf = () => body(PDF, "banners.pdf");
const csv = () => body(Buffer.from(`Task\r\n${randomBytes(8).toString("hex")}\r\n`), "tasks.csv");

async function world() {
  const { a } = await seedTwoWorkspaces(db);
  const admin: WorkActor = { ...a.ctx, membershipId: a.membershipId, role: "ADMIN" };
  const user = await db.user.create({
    data: { email: `${randomBytes(8).toString("hex")}@example.test` },
  });
  const second = await db.membership.create({
    data: { ...a.ctx, userId: user.id, role: "ADMIN" },
  });
  const other: WorkActor = { ...a.ctx, membershipId: second.id, role: "ADMIN" };
  const client = await forWorkspace(admin, db).clients.create("Acme");
  const task = async () => {
    const made = await createTask(
      admin,
      {
        title: "Banner set",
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
    return made.key;
  };
  /** `count` files this person attached `ago` milliseconds back. */
  const attached = (actor: WorkActor, count: number, ago = 60_000, newValue = "old.pdf") =>
    db.activityEntry.createMany({
      data: Array.from({ length: count }, () => ({
        ...a.ctx,
        entityType: "task",
        entityId: "some-task",
        actorId: actor.membershipId,
        field: "deliverable",
        newValue,
        source: "APP" as const,
        createdAt: new Date(Date.now() - ago),
      })),
    });
  return { admin, other, task, attached };
}

const put = (actor: WorkActor, key: string, file = pdf(), replaces = "") =>
  uploadFile(actor, key, file, replaces, db, store);

it("lets the last one of the hour through and refuses the next, storing nothing", async () => {
  const w = await world();
  await w.attached(w.admin, UPLOADS_PER_HOUR - 1);
  const before = await files();
  expect(await put(w.admin, await w.task())).toEqual({ status: "ok" });
  expect(await files()).toBe(before + 1);

  const key = await w.task();
  const refused = pdf();
  expect(await put(w.admin, key, refused)).toEqual(FAILED);
  expect(refused.read).toBe(false);
  expect(await files()).toBe(before + 1);
  expect(await db.deliverable.count({ where: { workspaceId: w.admin.workspaceId } })).toBe(1);

  // Another person in the same workspace is not held up, nor is adding a link.
  expect(await saveLink(w.admin, key, "https://example.com/a", "", db)).toEqual({ status: "ok" });
  expect(await put(w.other, await w.task())).toEqual({ status: "ok" });
});

it("counts imports with task files, and refuses both kinds of import", async () => {
  const w = await world();
  await w.attached(w.admin, UPLOADS_PER_HOUR - 1);
  expect(await uploadImportFile(w.admin, csv(), db)).toMatchObject({ status: "ok" });
  const refused = csv();
  expect(await uploadImportFile(w.admin, refused, db)).toEqual(FAILED);
  expect(refused.read).toBe(false);
  let fetched = false;
  const fetcher = {
    fetchCsv: async () => {
      fetched = true;
      return { status: "unavailable" } as const;
    },
  };
  const link = `https://docs.google.com/spreadsheets/d/1${"a".repeat(32)}/edit`;
  expect(await importGoogleSheet(w.admin, link, fetcher, db)).toEqual(FAILED);
  expect(fetched).toBe(false);
  expect(await put(w.admin, await w.task())).toEqual(FAILED);
  expect(await db.importBatch.count({ where: { workspaceId: w.admin.workspaceId } })).toBe(1);
  expect(await uploadImportFile(w.other, csv(), db)).toMatchObject({ status: "ok" });
});

it("forgets uploads after an hour, does not count links, and does count removed files", async () => {
  const w = await world();
  await w.attached(w.admin, UPLOADS_PER_HOUR, UPLOAD_WINDOW_MS + 60_000);
  await w.attached(w.admin, UPLOADS_PER_HOUR, 60_000, "https://example.com/a.pdf");
  await w.attached(w.admin, UPLOADS_PER_HOUR - 1);
  const key = await w.task();
  expect(await put(w.admin, key)).toEqual({ status: "ok" });
  const row = await db.deliverable.findFirstOrThrow({
    where: { workspaceId: w.admin.workspaceId },
  });
  expect(await removeDeliverable(w.admin, key, row.id, db, store)).toEqual({ status: "ok" });
  expect(await put(w.admin, key)).toEqual(FAILED);
});

it("holds when files arrive at the same moment, leaving no file of a refused one", async () => {
  const w = await world();
  await w.attached(w.admin, UPLOADS_PER_HOUR - 1);
  const keys = [await w.task(), await w.task(), await w.task()];
  const before = await files();
  // Nobody finishes sending until all three have passed the first look.
  let waiting = 0;
  let open = () => {};
  const all = new Promise<void>((resolve) => (open = resolve));
  const together = () => ({
    ...pdf(),
    content: (async function* () {
      if (++waiting === keys.length) open();
      await all;
      yield PDF;
    })(),
  });
  const outcomes = await Promise.all(keys.map((key) => uploadFile(w.admin, key, together(), "", db, store)));
  expect(outcomes.map((o) => o.status).sort()).toEqual(["failed", "failed", "ok"]);
  expect(await files()).toBe(before + 1);
});

it("is answered by each route with its existing 400 failed", async () => {
  const w = await world();
  await w.attached(w.admin, UPLOADS_PER_HOUR);
  state.actor = w.admin;
  const key = await w.task();
  const before = await files();
  const request = (path: string, content: string, headers: Record<string, string>) =>
    new Request(`${ORIGIN}${path}`, {
      method: "POST",
      body: content,
      headers: {
        origin: ORIGIN,
        "x-screen": w.admin.membershipId,
        "content-length": String(content.length),
        ...headers,
      },
    });
  const { POST: deliverable } = await import("../../src/app/api/tasks/[id]/deliverable/route");
  const { POST: spreadsheet } = await import("../../src/app/api/import/upload/route");
  const { POST: sheet } = await import("../../src/app/api/import/sheet/route");
  const answers = [
    await deliverable(
      request(`/api/tasks/${key}/deliverable`, PDF.toString(), { "x-file-name": "a.pdf", "x-replaces": "" }),
      { params: Promise.resolve({ id: key }) },
    ),
    await spreadsheet(request("/api/import/upload", "Task\r\nA\r\n", { "x-file-name": "a.csv" })),
    await sheet(
      request(
        "/api/import/sheet",
        JSON.stringify({ link: `https://docs.google.com/spreadsheets/d/1${"a".repeat(32)}/edit` }),
        {},
      ),
    ),
  ];
  for (const response of answers) {
    expect(response.status, response.url).toBe(400);
    expect(await response.json()).toEqual(FAILED);
  }
  expect(state.fetched).toBe(0);
  expect(await files()).toBe(before);
});
