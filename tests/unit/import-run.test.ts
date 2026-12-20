// E09 S76: the rules of running an import that need no database.
import { describe, expect, it } from "vitest";
import {
  IMPORT_CHUNK_SIZE,
  IMPORT_RUN_JOB,
  countsOf,
  importRunJobKey,
  importRunKeyPrefix,
  newTaskFrom,
  percentOf,
  plural,
  processedOf,
  readPayload,
  reportCsv,
  reportFileName,
  reportedOf,
  tagsFor,
} from "../../src/lib/import-run";
import type { ResolvedTask } from "../../src/lib/import-validate";

const TASK: ResolvedTask = {
  title: "Draft Q1 newsletter",
  description: "Send after approval",
  clientId: "c1",
  projectId: "p1",
  ownerId: "m1",
  statusId: "s1",
  priority: "HIGH",
  startDate: "2027-01-05",
  dueDate: "2027-01-15",
  tags: ["email", "q1"],
};

describe("the job and its keys", () => {
  it("works in chunks of 200 rows", () => {
    expect(IMPORT_CHUNK_SIZE).toBe(200);
    // 5,000 rows is 25 chunks, 450 is 3 (the last one short).
    expect(Math.ceil(5000 / IMPORT_CHUNK_SIZE)).toBe(25);
    expect(Math.ceil(450 / IMPORT_CHUNK_SIZE)).toBe(3);
  });

  it("keys every job of a run by batch, run and chunk, under one prefix", () => {
    expect(importRunKeyPrefix("b1", 2)).toBe("import.run:b1:2:");
    expect(importRunJobKey("b1", 2, 7)).toBe("import.run:b1:2:7");
    expect(importRunJobKey("b1", 2, 7).startsWith(importRunKeyPrefix("b1", 2))).toBe(true);
    // A resume is a different run, so its keys never clash with the first run's.
    expect(importRunJobKey("b1", 1, 0)).not.toBe(importRunJobKey("b1", 2, 0));
    // A prefix of one batch is never the prefix of another run's jobs.
    expect(importRunJobKey("b1", 12, 0).startsWith(importRunKeyPrefix("b1", 1))).toBe(false);
    expect(IMPORT_RUN_JOB).toBe("import.run");
  });

  it("reads a payload that is ours and nothing else", () => {
    expect(readPayload({ batchId: "b", runNo: 1, seq: 0 })).toEqual({ batchId: "b", runNo: 1, seq: 0 });
    for (const bad of [null, undefined, "x", 3, [], {}, { batchId: "", runNo: 1, seq: 0 }, { batchId: "b", runNo: "1", seq: 0 }, { batchId: "b", runNo: 1 }, { batchId: 4, runNo: 1, seq: 0 }]) {
      expect(readPayload(bad)).toBeNull();
    }
  });
});

describe("row to task", () => {
  it("makes the task fields, with Internal visibility and dates as days", () => {
    const task = newTaskFrom(TASK, { number: 41, assignedById: "me" });
    expect(task).toMatchObject({
      number: 41,
      title: "Draft Q1 newsletter",
      description: "Send after approval",
      clientId: "c1",
      projectId: "p1",
      ownerId: "m1",
      assignedById: "me",
      statusId: "s1",
      priority: "HIGH",
      visibility: "INTERNAL",
    });
    expect(task.startDate?.toISOString()).toBe("2027-01-05T00:00:00.000Z");
    expect(task.dueDate?.toISOString()).toBe("2027-01-15T00:00:00.000Z");
  });

  it("leaves a missing date, client and project empty", () => {
    const task = newTaskFrom({ ...TASK, startDate: null, dueDate: null, clientId: null, projectId: null }, { number: 1, assignedById: "me" });
    expect(task).toMatchObject({ startDate: null, dueDate: null, clientId: null, projectId: null });
  });

  it("keeps at most the tags a task may have, and says how many were left out", () => {
    expect(tagsFor(["a", "b"], 10)).toEqual({ kept: ["a", "b"], dropped: 0 });
    const many = Array.from({ length: 13 }, (_, i) => `t${i}`);
    expect(tagsFor(many, 10)).toEqual({ kept: many.slice(0, 10), dropped: 3 });
  });
});

describe("progress", () => {
  const counts = countsOf(212, { PENDING: 114, CREATED: 91, SKIPPED: 7 });

  it("counts every state, leaving out none", () => {
    expect(counts).toEqual({ rows: 212, created: 91, skipped: 7, failed: 0, already: 0, pending: 114 });
    expect(processedOf(counts)).toBe(98);
    expect(reportedOf({ ...counts, failed: 2 })).toBe(9);
  });

  it("never reads 100% until nothing is left, and 46% for 98 of 212", () => {
    expect(percentOf(counts)).toBe(46);
    expect(percentOf(countsOf(1000, { PENDING: 1, CREATED: 999 }))).toBe(99);
    expect(percentOf(countsOf(212, { CREATED: 200, SKIPPED: 12 }))).toBe(100);
    expect(percentOf(countsOf(0, {}))).toBe(100);
  });

  it("words counts with a singular", () => {
    expect(plural(1, "row")).toBe("1 row");
    expect(plural(5000, "row")).toBe("5,000 rows");
  });
});

describe("the error report", () => {
  it("names the file by the import, safe in a header", () => {
    expect(reportFileName("client-tasks-q1.csv")).toBe("import-report-client-tasks-q1.csv");
    expect(reportFileName("Q1 plan (final).xlsx")).toBe("import-report-Q1-plan-final.csv");
    expect(reportFileName('..\\"evil\r\n.csv')).toBe("import-report-evil.csv");
    expect(reportFileName("....csv")).toBe("import-report-file.csv");
    expect(reportFileName("tasks")).toBe("import-report-tasks.csv");
  });

  it("is a header, the row number, the cells as they were and the reason", () => {
    const csv = reportCsv(["Task", "Client"], [
      { rowNumber: 7, cells: ["Refresh pricing page", "Bluebrd Dental"], reason: 'Unknown client "Bluebrd Dental".' },
      { rowNumber: 41, cells: ["", "Northwind Foods"], reason: "Missing title." },
    ]);
    expect(csv).toBe(
      '\uFEFFRow,Task,Client,Reason\r\n7,Refresh pricing page,Bluebrd Dental,"Unknown client ""Bluebrd Dental""."\r\n41,,Northwind Foods,Missing title.\r\n',
    );
  });

  it("writes every cell that a spreadsheet would run as a formula as text", () => {
    const csv = reportCsv(["Task", "Notes"], [
      { rowNumber: 1, cells: ['=HYPERLINK("x")', "+1"], reason: "-bad" },
      { rowNumber: 2, cells: ["@SUM(1)", "\tTab"], reason: "\rCR" },
      { rowNumber: 3, cells: ["fine = ok"], reason: null },
    ]);
    const body = csv.slice(1);
    expect(body).toContain("\r\n1,\"'=HYPERLINK(\"\"x\"\")\",'+1,'-bad\r\n");
    expect(body).toContain("2,'@SUM(1),");
    expect(body).toContain("'\tTab");
    expect(body).toContain("'\rCR");
    // A number (the row) is not text, and an equals sign inside a cell is harmless.
    expect(body).toContain("\r\n3,fine = ok,,\r\n");
    expect(body).not.toMatch(/\r\n[^']?=/);
  });

  it("pads a short row and leaves out cells beyond the headers' columns", () => {
    const csv = reportCsv(["A", "B", "C"], [{ rowNumber: 2, cells: ["x"], reason: "r" }]);
    expect(csv).toBe("\uFEFFRow,A,B,C,Reason\r\n2,x,,,r\r\n");
  });
});
