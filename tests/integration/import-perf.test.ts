// S76: running a 5,000-row import on the server: every chunk of 200 rows, from
// Start to done, with the tasks, their history and the row results written. The
// bound is on the whole run (25 chunks) and is tighter than a person would wait
// for it: it leaves out the page and the polling. Another workspace has rows in
// the same database. Runs only in the timing project (npm run test:perf).
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { IMPORT_CHUNK_SIZE, IMPORT_RUN_JOB } from "../../src/lib/import-run";
import { IMPORT_PERF_ROWS, SERVER_BUDGET_MS } from "../../src/lib/perf-budget";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { runDueJobs } from "../../src/server/jobs";
import type { WorkActor } from "../../src/server/work/actor";
import { saveImportMapping } from "../../src/server/work/import-mapping";
import { importRunHandler, openImportRun, startImport } from "../../src/server/work/import-run";
import { uploadImportFile } from "../../src/server/work/imports";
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
const hex = () => randomBytes(8).toString("hex");

beforeAll(() => createMigratedDatabase(url, configured), 120_000);
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
});

async function* once(bytes: Buffer) {
  yield bytes;
}

describe("a 5,000-row import on the server", () => {
  it("runs from Start to done within the budget, one task per row, numbered in order", async () => {
    const { a } = await seedTwoWorkspaces(db);
    const admin: WorkActor = { workspaceId: a.workspaceId, membershipId: a.membershipId, role: "ADMIN" };
    const data = forWorkspace(admin, db);
    const id = hex();
    const clients = [];
    for (let i = 0; i < 20; i++) clients.push(await data.clients.create(`Client ${i} ${id}`));

    const lines = ["Task,Client,Priority,Tags"];
    for (let i = 0; i < IMPORT_PERF_ROWS; i++) {
      lines.push(`Task ${i + 1} ${id},${clients[i % clients.length].name},High,"tag-${i % 5}-${id}"`);
    }
    const body = Buffer.from(lines.join("\r\n") + "\r\n", "utf8");
    const uploaded = await uploadImportFile(admin, { name: `perf-${id}.csv`, size: body.length, content: once(body) }, db);
    if (uploaded.status !== "ok") throw new Error(JSON.stringify(uploaded));
    const batch = uploaded.summary.batchId;
    const saved = await saveImportMapping(
      admin,
      batch,
      { mapping: ["title", "client", "priority", "tags"], dateOrder: null, fixes: [] },
      db,
    );
    expect(saved.status).toBe("ok");

    const before = performance.now();
    expect(await startImport(admin, batch, db)).toEqual({ status: "ok", started: true });
    let jobs = 0;
    for (let guard = 0; guard < 100; guard++) {
      const summary = await runDueJobs({
        now: new Date(Date.now() + 60_000),
        handlers: { [IMPORT_RUN_JOB]: importRunHandler },
        db,
        dedupePrefix: `${IMPORT_RUN_JOB}:${batch}:`,
        limit: 1,
      });
      if (summary.claimed === 0) break;
      jobs += summary.claimed;
    }
    const ms = performance.now() - before;
    console.log(
      `[perf] import of ${IMPORT_PERF_ROWS} rows: ${ms.toFixed(0)} ms in ${jobs} chunks (bound ${SERVER_BUDGET_MS.import} ms)`,
    );

    // 25 full chunks, then one that finds nothing left and finishes the batch.
    expect(jobs).toBe(Math.ceil(IMPORT_PERF_ROWS / IMPORT_CHUNK_SIZE) + 1);
    const read = await openImportRun(admin, batch, db);
    if (read.status !== "ok") throw new Error(read.status);
    expect(read.run.phase).toBe("done");
    expect(read.run.counts).toMatchObject({ rows: IMPORT_PERF_ROWS, created: IMPORT_PERF_ROWS, failed: 0 });
    const numbers = await db.task.aggregate({
      where: { workspaceId: a.workspaceId },
      _min: { number: true },
      _max: { number: true },
      _count: true,
    });
    expect(numbers._count).toBe(IMPORT_PERF_ROWS);
    expect(numbers._min.number).toBe(1);
    expect(numbers._max.number).toBe(IMPORT_PERF_ROWS);
    expect(ms).toBeLessThan(SERVER_BUDGET_MS.import);
  }, 300_000);
});
