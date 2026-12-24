// S57: the dashboard's server-side work at 5,000 tasks, with another workspace's
// rows in the same database. The bounds are tighter than the browser budgets
// (src/lib/perf-budget.ts): they leave out rendering and the network. Fails when
// a bound is exceeded. Every row is seeded here and removed again at the end.
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  median,
  PERF_SEED,
  SERVER_BUDGET_MS,
  SERVER_SAMPLES,
} from "../../src/lib/perf-budget";
import { createDbClient } from "../../src/server/db";
import { csvStream, xlsxBuffer } from "../../src/server/export/write-file";
import { pdfBuffer } from "../../src/server/export/write-pdf";
import { openExport } from "../../src/server/work/export";
import type { WorkActor } from "../../src/server/work/actor";
import {
  getAttention,
  getDashboardBoard,
  getDashboardCalendar,
  getDashboardList,
  getDashboardSummary,
} from "../../src/server/work/dashboard";
import { planPerfSeed, removeSeed, writeSeed } from "../support/perf-seed";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
const NOW = new Date();
const seed = planPerfSeed(NOW);

let admin: WorkActor;

beforeAll(async () => {
  await createMigratedDatabase(url, configured);
  await writeSeed(db, seed);
  admin = {
    workspaceId: seed.main.workspace.id,
    membershipId: seed.main.memberships[0].id,
    role: "ADMIN",
    clientId: null,
  };
}, 120_000);

afterAll(async () => {
  await removeSeed(db, seed);
  await db.$disconnect();
  await dropDatabase(url, configured);
});

/** One warm-up call, then the median of `SERVER_SAMPLES` timed calls, in ms. */
async function timed(run: () => Promise<unknown>): Promise<number> {
  await run();
  const samples: number[] = [];
  for (let i = 0; i < SERVER_SAMPLES; i++) {
    const start = performance.now();
    await run();
    samples.push(performance.now() - start);
  }
  return median(samples);
}

const report = (name: string, ms: number, bound: number) =>
  console.log(`[perf] ${name}: median ${ms.toFixed(1)} ms (bound ${bound} ms)`);

describe("dashboard server work at 5,000 tasks", () => {
  it("seeded what it claims, in its own workspace", async () => {
    const count = await db.task.count({
      where: { workspaceId: seed.main.workspace.id },
    });
    expect(count).toBe(PERF_SEED.main.tasks);
    const noise = await db.task.count({
      where: { workspaceId: seed.noise.workspace.id },
    });
    expect(noise).toBe(PERF_SEED.noise.tasks);
    // The approval triggers agree with the seed's own idea of each task.
    const pending = await db.task.count({
      where: { workspaceId: seed.main.workspace.id, approvalState: "PENDING" },
    });
    expect(pending).toBe(
      seed.main.tasks.filter((t) => t.approvalState === "PENDING").length,
    );
  });

  it("the summary counts in time", async () => {
    const ms = await timed(() => getDashboardSummary(admin, NOW, db));
    report("summary", ms, SERVER_BUDGET_MS.summary);
    expect(ms).toBeLessThan(SERVER_BUDGET_MS.summary);
    const counts = await getDashboardSummary(admin, NOW, db);
    expect(counts!.open).toBeGreaterThan(1000);
  });

  it("the attention panel in time", async () => {
    const ms = await timed(() => getAttention(admin, NOW, db));
    report("attention", ms, SERVER_BUDGET_MS.attention);
    expect(ms).toBeLessThan(SERVER_BUDGET_MS.attention);
    const panel = await getAttention(admin, NOW, db);
    expect(panel!.groups.every((g) => g.ok)).toBe(true);
  });

  it("a filtered list in time", async () => {
    const urgent = seed.main.tasks.find((t) => t.priority === "URGENT")!;
    const tag = seed.main.tags[0].id;
    const filters = [
      "priority=urgent&priority=high",
      `client=${urgent.clientId}&status=${urgent.statusId}`,
      `priority=high&approval=pending&tag=${tag}&open=1`,
      "due=overdue&open=1&page=3",
    ];
    for (const query of filters) {
      const ms = await timed(() =>
        getDashboardList(admin, new URLSearchParams(query), NOW, db),
      );
      report(`list ${query}`, ms, SERVER_BUDGET_MS.filteredList);
      expect(ms, query).toBeLessThan(SERVER_BUDGET_MS.filteredList);
    }
    const list = await getDashboardList(
      admin,
      new URLSearchParams("priority=urgent"),
      NOW,
      db,
    );
    expect(list!.list.total).toBe(
      seed.main.tasks.filter((t) => t.priority === "URGENT").length,
    );
  });

  // S51: one groupBy on the filtered set, then the page, for each grouping.
  it("a grouped list in time, and its headings add up", async () => {
    for (const query of [
      "group=client",
      "group=assignee",
      "group=status&page=3",
      "group=project&open=1",
      "group=client&priority=high&page=2",
    ]) {
      const ms = await timed(() =>
        getDashboardList(admin, new URLSearchParams(query), NOW, db),
      );
      report(`grouped ${query}`, ms, SERVER_BUDGET_MS.groupedList);
      expect(ms, query).toBeLessThan(SERVER_BUDGET_MS.groupedList);
    }
    const list = await getDashboardList(
      admin,
      new URLSearchParams("group=client"),
      NOW,
      db,
    );
    expect(list!.groupFailed).toBe(false);
    const { grouping, total } = list!.list;
    expect(total).toBe(PERF_SEED.main.tasks);
    expect(grouping!.groups).toBeGreaterThan(10);
    // The headings on the page hold exactly the rows on the page.
    expect(
      grouping!.sections.reduce((sum, section) => sum + section.rows.length, 0),
    ).toBe(list!.list.rows.length);
  });

  // S55: one groupBy by status, then the first 50 cards of every column.
  it("the Kanban board in time, and its columns add up", async () => {
    const tag = seed.main.tags[0].id;
    for (const query of [
      "view=kanban",
      "view=kanban&priority=high&priority=urgent",
      `view=kanban&approval=pending&tag=${tag}`,
      "view=kanban&due=overdue",
    ]) {
      const ms = await timed(() =>
        getDashboardBoard(admin, new URLSearchParams(query), NOW, db),
      );
      report(`kanban ${query}`, ms, SERVER_BUDGET_MS.kanban);
      expect(ms, query).toBeLessThan(SERVER_BUDGET_MS.kanban);
    }
    const board = await getDashboardBoard(
      admin,
      new URLSearchParams("view=kanban"),
      NOW,
      db,
    );
    expect(board!.total).toBe(PERF_SEED.main.tasks);
    expect(board!.columns.every((column) => column.cards.length <= 50)).toBe(true);
    expect(board!.columns.some((column) => column.cards.length === 50)).toBe(true);
  });

  // S56: the whole visible grid of a month, with its chips and day totals.
  it("the Calendar month in time, and its days add up", async () => {
    const tag = seed.main.tags[0].id;
    const next = new Date(NOW.getTime() + 31 * 86_400_000).toISOString().slice(0, 7);
    for (const query of [
      "view=calendar",
      `view=calendar&month=${next}`,
      "view=calendar&priority=high&priority=urgent",
      `view=calendar&approval=pending&tag=${tag}`,
      "view=calendar&due=overdue",
    ]) {
      const ms = await timed(() =>
        getDashboardCalendar(admin, new URLSearchParams(query), NOW, db),
      );
      report(`calendar ${query}`, ms, SERVER_BUDGET_MS.calendar);
      expect(ms, query).toBeLessThan(SERVER_BUDGET_MS.calendar);
    }
    const month = await getDashboardCalendar(
      admin,
      new URLSearchParams("view=calendar"),
      NOW,
      db,
    );
    // The seed spreads due dates over months: this one is busy.
    expect(month!.inMonth).toBeGreaterThan(300);
    expect(month!.days.every((day) => day.chips.length === Math.min(3, day.total))).toBe(true);
    const grid = month!.days.reduce((sum, day) => sum + day.total, 0);
    const dated = seed.main.tasks.filter(
      (t) =>
        t.dueDate !== null &&
        t.dueDate.toISOString().slice(0, 10) >= month!.days[0].iso &&
        t.dueDate.toISOString().slice(0, 10) <= month!.days[month!.days.length - 1].iso,
    ).length;
    expect(grid).toBe(dated);
    expect(month!.total).toBe(PERF_SEED.main.tasks);
    expect(month!.noDue).toBe(seed.main.tasks.filter((t) => t.dueDate === null).length);
  });

  // E09 S78: a view of 5,000 tasks read in five keyset pages and written out, as
  // the export route does, to the last byte of the CSV and the whole workbook.
  it("an export of 5,000 tasks in time, with every task once", async () => {
    const all = new URLSearchParams("");
    const csv = async () => {
      const opened = await openExport(admin, all, NOW, db);
      if (opened.status !== "ok") throw new Error("denied");
      const reader = (await csvStream(opened.pages(), null)).getReader();
      let bytes = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return bytes;
        bytes += value.byteLength;
      }
    };
    const xlsx = async () => {
      const opened = await openExport(admin, all, NOW, db);
      if (opened.status !== "ok") throw new Error("denied");
      return (await xlsxBuffer(opened.pages(), null)).length;
    };
    const csvMs = await timed(csv);
    report("export csv", csvMs, SERVER_BUDGET_MS.export);
    expect(csvMs).toBeLessThan(SERVER_BUDGET_MS.export);
    const xlsxMs = await timed(xlsx);
    report("export xlsx", xlsxMs, SERVER_BUDGET_MS.exportXlsx);
    expect(xlsxMs).toBeLessThan(SERVER_BUDGET_MS.exportXlsx);
    const opened = await openExport(admin, all, NOW, db);
    if (opened.status !== "ok") throw new Error("denied");
    expect(opened.count).toBe(PERF_SEED.main.tasks);
    const numbers = new Set<number>();
    for await (const page of opened.pages()) {
      for (const task of page) numbers.add(task.number);
    }
    expect(numbers.size).toBe(PERF_SEED.main.tasks);
  });

  // E09 S147: the largest PDF there can be (EXPORT_CAP). Building it is work for the
  // processor, and the server answers nobody while it does it, so the longest wait
  // counts too.
  it("a PDF of 5,000 tasks in time, without holding up the server", async () => {
    const waits: number[] = [];
    let rows = 0;
    const pdf = async () => {
      let longest = 0;
      let last = performance.now();
      const timer = setInterval(() => {
        const now = performance.now();
        longest = Math.max(longest, now - last);
        last = now;
      }, 5);
      try {
        const opened = await openExport(admin, new URLSearchParams(""), NOW, db);
        if (opened.status !== "ok") throw new Error("denied");
        const made = await pdfBuffer(opened.pages(), {
          exportedAt: "24 Dec 2026, 10:30",
          count: opened.count,
          notice: null,
        });
        rows = made.rows;
        // So that a wait that lasted until the end is seen too.
        await new Promise((resolve) => setTimeout(resolve, 10));
      } finally {
        clearInterval(timer);
      }
      waits.push(longest);
    };
    const ms = await timed(pdf);
    report("export pdf", ms, SERVER_BUDGET_MS.exportPdf);
    // Without the warm-up call, as in `timed`.
    const wait = median(waits.slice(1));
    report("export pdf, longest wait", wait, SERVER_BUDGET_MS.exportPdfWait);
    expect(rows).toBe(PERF_SEED.main.tasks);
    expect(ms).toBeLessThan(SERVER_BUDGET_MS.exportPdf);
    expect(wait).toBeLessThan(SERVER_BUDGET_MS.exportPdfWait);
  });

  // E08 S64: subtasks are rows of their own, and a list line carries its parent's
  // number and its done/total from two grouped reads. Last, because it changes
  // the seed: it makes some tasks subtasks of others of the same client.
  it("lists stay in time with subtasks in the 5,000", async () => {
    const made = await db.$executeRawUnsafe(
      `WITH sized AS (
         SELECT id, client_id, number, visibility,
                count(*) OVER (PARTITION BY client_id) AS size,
                row_number() OVER (PARTITION BY client_id ORDER BY number) AS asc_rn,
                row_number() OVER (PARTITION BY client_id ORDER BY number DESC) AS desc_rn
           FROM tasks
          WHERE workspace_id = $1 AND client_id IS NOT NULL AND parent_id IS NULL
       ), parents AS (
         SELECT id, client_id, asc_rn FROM sized WHERE size > 60 AND asc_rn <= 5
       ), kids AS (
         SELECT id, client_id, desc_rn FROM sized
          WHERE size > 60 AND desc_rn <= 40 AND visibility = 'INTERNAL'
       )
       UPDATE tasks t SET parent_id = p.id
         FROM kids k JOIN parents p
           ON p.client_id = k.client_id AND p.asc_rn = (k.desc_rn % 5) + 1
        WHERE t.id = k.id AND t.workspace_id = $1`,
      seed.main.workspace.id,
    );
    expect(made).toBeGreaterThan(100);
    for (const query of ["priority=urgent&priority=high", "due=overdue&open=1&page=3", ""]) {
      const ms = await timed(() =>
        getDashboardList(admin, new URLSearchParams(query), NOW, db),
      );
      report(`list with subtasks ${query}`, ms, SERVER_BUDGET_MS.filteredList);
      expect(ms, query).toBeLessThan(SERVER_BUDGET_MS.filteredList);
    }
    const list = await getDashboardList(admin, new URLSearchParams(""), NOW, db);
    // Subtasks stay in the total: they are tasks.
    expect(list!.list.total).toBe(PERF_SEED.main.tasks);
    const grouped = await getDashboardBoard(admin, new URLSearchParams("view=kanban"), NOW, db);
    expect(grouped).not.toBeNull();
  });
});
