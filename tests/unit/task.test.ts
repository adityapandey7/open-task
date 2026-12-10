// S15: what the task form and the server accept.
import { describe, expect, it } from "vitest";
import {
  checkTask,
  mayOwn,
  parseDay,
  taskKey,
  taskNumber,
  type TaskInput,
} from "../../src/lib/task";
import { DEFAULT_STATUSES, defaultStatus } from "../../src/server/work/statuses";

const input: TaskInput = {
  title: "Design banner set",
  description: "",
  clientId: "",
  projectId: "",
  ownerId: "m1",
  statusId: "s1",
  priority: "MEDIUM",
  startDate: "",
  dueDate: "",
};
const errorsFor = (changes: Partial<TaskInput>) => {
  const check = checkTask({ ...input, ...changes });
  return check.status === "invalid" ? check.errors : check.status;
};

describe("short IDs", () => {
  it("are T- and the number", () => {
    expect(taskKey(245)).toBe("T-245");
    expect(taskNumber("T-245")).toBe(245);
  });

  it.each(["245", "t-245", "T-0", "T-007", "T-1.5", "T-", "T-1x", 7, null])(
    "reads nothing from %j",
    (key) => {
      expect(taskNumber(key)).toBeNull();
    },
  );
});

describe("default statuses", () => {
  it("are the seven of the epic, each with a category", () => {
    expect(DEFAULT_STATUSES.map((s) => [s.name, s.category])).toEqual([
      ["Not started", "NOT_STARTED"],
      ["In progress", "ACTIVE"],
      ["Under review", "ACTIVE"],
      ["Waiting for client", "WAITING"],
      ["Changes requested", "WAITING"],
      ["Parked", "PARKED"],
      ["Completed", "DONE"],
    ]);
    expect(DEFAULT_STATUSES.map((s) => s.position)).toEqual([
      1, 2, 3, 4, 5, 6, 7,
    ]);
  });

  it("start a task by category, not by name", () => {
    const renamed = DEFAULT_STATUSES.map((status, index) => ({
      ...status,
      id: String(index),
      name: `Renamed ${index}`,
    })).reverse();
    expect(defaultStatus(renamed).category).toBe("NOT_STARTED");
  });
});

describe("checking a task", () => {
  it("trims and keeps what was typed", () => {
    expect(
      checkTask({
        ...input,
        title: "  Design   banner ",
        description: " one\r\ntwo\u0000 ",
        startDate: "2026-12-10",
        dueDate: "2026-12-10",
      }),
    ).toMatchObject({
      status: "ok",
      values: {
        title: "Design banner",
        description: "one\ntwo",
        startDate: new Date("2026-12-10T00:00:00Z"),
        dueDate: new Date("2026-12-10T00:00:00Z"),
      },
    });
  });

  it.each(["", "   ", "​"])("needs a title, not %j", (title) => {
    expect(errorsFor({ title })).toEqual({ title: "Enter a title." });
  });

  it("limits the lengths in characters", () => {
    expect(errorsFor({ title: "😀".repeat(200) })).toBe("ok");
    expect(errorsFor({ title: "x".repeat(201) })).toEqual({
      title: "Use 200 characters or fewer.",
    });
    expect(errorsFor({ description: "x".repeat(10_001) })).toEqual({
      description: "Use 10,000 characters or fewer.",
    });
  });

  it("rejects a due date before the start date", () => {
    expect(
      errorsFor({ title: "", startDate: "2026-12-15", dueDate: "2026-12-10" }),
    ).toEqual({
      title: "Enter a title.",
      dueDate: "Due date cannot be before the start date.",
    });
  });

  it.each(["2026-02-30", "10-12-2026", "0020-01-01", "soon"])(
    "rejects the date %j",
    (value) => {
      expect(parseDay(value)).toBeNull();
      expect(errorsFor({ dueDate: value })).toEqual({
        dueDate: "Enter a valid date.",
      });
    },
  );

  it.each([
    null,
    {},
    { ...input, title: 7 },
    { ...input, ownerId: ["m1", "m2"] },
    { ...input, priority: "NOW" },
    { ...input, title: "a\u0000b" },
  ])("calls %j malformed", (value) => {
    expect(checkTask(value)).toEqual({ status: "malformed" });
  });
});

describe("who may own", () => {
  const owner = { id: "m", name: "M", guest: false };

  it("limits a Manager to their clients, and never client-less work", () => {
    const manager = { ...owner, clientIds: ["c1"] };
    expect(mayOwn(manager, "c1")).toBe(true);
    expect(mayOwn(manager, "c2")).toBe(false);
    expect(mayOwn(manager, "")).toBe(false);
  });

  it("does not limit others", () => {
    expect(mayOwn({ ...owner, clientIds: null }, "c2")).toBe(true);
  });
});
