// E10 S87: who is reminded of what, and what the WhatsApp message is filled with.
import { describe, expect, it } from "vitest";
import {
  REMINDERS_PER_MORNING,
  remindersFor,
  reminderJobKey,
  reminderMessage,
  reminderSendKey,
  stageOf,
  type ReminderCandidate,
} from "../../src/lib/reminder-message";

const today = new Date("2026-12-22T00:00:00Z");
const tomorrow = new Date("2026-12-23T00:00:00Z");
const yesterday = new Date("2026-12-21T00:00:00Z");

const task = (number: number, over: Partial<ReminderCandidate> = {}): ReminderCandidate => ({
  id: `task-${number}`,
  number,
  dueDate: today,
  ownerId: "priya",
  closed: false,
  parked: false,
  reportedDone: false,
  ...over,
});

describe("stageOf", () => {
  it("reminds an open task that is due today", () => {
    expect(stageOf(task(1), today, false)).toBe("today");
  });

  it("reminds tomorrow's task only when the morning before was chosen", () => {
    expect(stageOf(task(1, { dueDate: tomorrow }), today, false)).toBeNull();
    expect(stageOf(task(1, { dueDate: tomorrow }), today, true)).toBe("tomorrow");
  });

  it("does not remind a task with no due date, an overdue one or one due later", () => {
    expect(stageOf(task(1, { dueDate: null }), today, true)).toBeNull();
    expect(stageOf(task(1, { dueDate: yesterday }), today, true)).toBeNull();
    expect(stageOf(task(1, { dueDate: new Date("2026-12-24T00:00:00Z") }), today, true)).toBeNull();
  });

  it("does not remind a completed, parked or Reported done task", () => {
    expect(stageOf(task(1, { closed: true }), today, true)).toBeNull();
    expect(stageOf(task(1, { parked: true }), today, true)).toBeNull();
    expect(stageOf(task(1, { reportedDone: true }), today, true)).toBeNull();
  });
});

describe("remindersFor", () => {
  it("is only the tasks this person owns", () => {
    const picks = remindersFor("priya", [task(1), task(2, { ownerId: "sam" })], today, false);
    expect(picks.map((pick) => pick.task.number)).toEqual([1]);
  });

  it("orders by task number and keeps today's before tomorrow's", () => {
    const picks = remindersFor(
      "priya",
      [task(9, { dueDate: tomorrow }), task(7), task(3), task(5, { dueDate: tomorrow })],
      today,
      true,
    );
    expect(picks.map((pick) => [pick.task.number, pick.stage])).toEqual([
      [3, "today"],
      [7, "today"],
      [5, "tomorrow"],
      [9, "tomorrow"],
    ]);
  });

  it("stops at five a morning, the lowest task numbers first", () => {
    const many = [9, 4, 1, 8, 2, 7, 3].map((number) => task(number));
    const picks = remindersFor("priya", many, today, false);
    expect(REMINDERS_PER_MORNING).toBe(5);
    expect(picks.map((pick) => pick.task.number)).toEqual([1, 2, 3, 4, 7]);
  });
});

describe("reminderMessage", () => {
  const facts = {
    recipientName: "Priya Nair",
    key: "T-318",
    title: "Send revised quote to Northwind Traders",
    client: "Northwind Traders",
    due: today,
    stage: "today" as const,
    taskUrl: "https://app.opentask.example/tasks/T-318",
  };

  it("fills the six values of task_due_reminder and nothing else", () => {
    expect(reminderMessage(facts)).toEqual({
      template: "task_due_reminder",
      params: {
        name: "Priya",
        key: "T-318",
        title: "Send revised quote to Northwind Traders",
        client: "Northwind Traders",
        due: "today, Tue 22 Dec",
        link: "https://app.opentask.example/tasks/T-318",
      },
    });
  });

  it("words the morning before, a task with no client and a long title", () => {
    const before = reminderMessage({ ...facts, due: tomorrow, stage: "tomorrow", client: null });
    expect(before.params.due).toBe("tomorrow, Wed 23 Dec");
    expect(before.params.client).toBe("Internal");
    const long = reminderMessage({
      ...facts,
      title: "Prepare the full brand guidelines handover pack for the whole studio team",
    });
    expect(long.params.title.length).toBeLessThanOrEqual(60);
    expect(long.params.title.endsWith("\u2026")).toBe(true);
  });

  it("says 'there' when the person has no name", () => {
    expect(reminderMessage({ ...facts, recipientName: null }).params.name).toBe("there");
  });
});

describe("the job keys", () => {
  it("are one per workspace and day, and one per person and day", () => {
    expect(reminderJobKey("w1", today)).toBe("notify.reminder:w1:2026-12-22");
    expect(reminderSendKey("m1", today)).toBe("reminder:m1:2026-12-22");
  });
});
