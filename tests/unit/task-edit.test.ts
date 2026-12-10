// S16: which fields may be changed, and what an edit may say.
import { describe, expect, it } from "vitest";
import {
  checkTaskEdit,
  datesOutOfOrder,
  EDITABLE_FIELDS,
  sentFields,
} from "../../src/lib/task";
import { ROLES } from "../../src/server/policy/permissions";
import { editableFields } from "../../src/server/policy/task-fields";

const day = (value: string) => new Date(`${value}T00:00:00Z`);
const PROGRESS = ["statusId", "startDate", "dueDate"];
const mine = { isTaskOwner: true };
const myClient = { inAssignedClient: true };

describe("field permissions", () => {
  it("lets an Admin, and the client's Manager, change everything", () => {
    expect(editableFields({ role: "ADMIN" }, {})).toEqual([...EDITABLE_FIELDS]);
    expect(editableFields({ role: "MANAGER" }, myClient)).toEqual([
      ...EDITABLE_FIELDS,
    ]);
    expect(editableFields({ role: "MANAGER" }, mine)).toEqual([]);
  });

  it("lets an owning Member or Guest change status and dates only", () => {
    for (const role of ["MEMBER", "GUEST"] as const) {
      expect(editableFields({ role }, mine), role).toEqual(PROGRESS);
      expect(editableFields({ role }, myClient), role).toEqual([]);
      expect(editableFields({ role }, {}), role).toEqual([]);
    }
  });

  it("lets a Client user change nothing", () => {
    const everything = {
      inAssignedClient: true,
      isTaskOwner: true,
      ownCompany: true,
      sharedWithClient: true,
    };
    expect(ROLES).toContain("CLIENT");
    expect(editableFields({ role: "CLIENT" }, everything)).toEqual([]);
  });
});

describe("what an edit may say", () => {
  it("takes only the fields that were sent, ignoring others", () => {
    expect(sentFields({ statusId: "s", clientId: "c", number: 4 })).toEqual([
      "statusId",
    ]);
    expect(sentFields(Object.create({ title: "inherited" }))).toEqual([]);
    expect(sentFields(null)).toEqual([]);
    expect(checkTaskEdit({ dueDate: "" })).toEqual({
      status: "ok",
      changes: { dueDate: null },
    });
  });

  it("rejects a due date before the start date, but not the same day", () => {
    expect(
      checkTaskEdit({ startDate: "2026-12-15", dueDate: "2026-12-10" }),
    ).toEqual({
      status: "invalid",
      errors: { dueDate: "Due date cannot be before the start date." },
    });
    expect(
      checkTaskEdit({ startDate: "2026-12-15", dueDate: "2026-12-15" }).status,
    ).toBe("ok");
    expect(datesOutOfOrder(day("2026-12-15"), day("2026-12-14"))).toBe(true);
    expect(datesOutOfOrder(null, day("2026-12-14"))).toBe(false);
    expect(datesOutOfOrder(day("2026-12-15"), null)).toBe(false);
  });

  it("names what is wrong with text and dates", () => {
    expect(
      checkTaskEdit({ title: "  ", startDate: "2026-02-31" }),
    ).toMatchObject({
      status: "invalid",
      errors: {
        title: "Enter a title.",
        startDate: "Enter a valid date.",
      },
    });
  });

  it("counts characters, not UTF-16 units", () => {
    // Two units each, one character.
    const emoji = "\u{1F600}";
    expect(checkTaskEdit({ title: emoji.repeat(200) }).status).toBe("ok");
    expect(checkTaskEdit({ title: emoji.repeat(201) })).toMatchObject({
      errors: { title: "Use 200 characters or fewer." },
    });
    expect(checkTaskEdit({ description: emoji.repeat(10_000) }).status).toBe(
      "ok",
    );
    expect(checkTaskEdit({ description: emoji.repeat(10_001) })).toMatchObject({
      errors: { description: "Use 10,000 characters or fewer." },
    });
  });

  it("calls what the form cannot produce malformed", () => {
    for (const input of [
      { title: 5 },
      { statusId: null },
      { priority: "NONE" },
      { visibility: "PUBLIC" },
      { title: "a\u0000b" },
      { description: "\ud800" },
    ]) {
      expect(checkTaskEdit(input).status, JSON.stringify(input)).toBe(
        "malformed",
      );
    }
  });
});
