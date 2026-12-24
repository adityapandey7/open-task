// E11 S145, S146: the dates, the typed name and the emails of a workspace's deletion.
import { describe, expect, it } from "vitest";
import {
  cancelledMail,
  DAY_MS,
  daysLeftText,
  deletedMail,
  deletionDue,
  deletionJobKey,
  dueAfterReminder,
  isWorkspaceName,
  plannedMail,
  reminderMail,
} from "../../src/lib/workspace-deletion";

const at = (iso: string) => new Date(iso);
const PLANNED = at("2026-12-24T05:00:00Z"); // 10:30 in India
const DUE = at("2027-01-07T05:00:00Z");
const LINK = "https://tasks.example.test/settings/delete-workspace";

describe("the dates", () => {
  it("are 14 days apart, to the minute", () => {
    expect(deletionDue(PLANNED)).toEqual(DUE);
  });

  it("move only when the reminder comes on the day itself, or later", () => {
    expect(dueAfterReminder(DUE, at("2027-01-06T05:00:00Z"))).toEqual(DUE);
    // 23:59 in India, the evening before.
    expect(dueAfterReminder(DUE, at("2027-01-06T18:29:00Z"))).toEqual(DUE);
    for (const late of ["2027-01-06T18:30:00Z", "2027-01-07T04:00:00Z", "2027-02-01T00:00:00Z"]) {
      expect(dueAfterReminder(DUE, at(late))).toEqual(new Date(+at(late) + DAY_MS));
    }
  });

  it("are counted in days of the workspace's calendar", () => {
    expect(daysLeftText(DUE, PLANNED)).toBe("In 14 days.");
    expect(daysLeftText(DUE, at("2027-01-05T18:29:00Z"))).toBe("In 2 days.");
    expect(daysLeftText(DUE, at("2027-01-05T18:30:00Z"))).toBe("Tomorrow.");
    expect(daysLeftText(DUE, at("2027-01-06T18:30:00Z"))).toBe("Today.");
    expect(daysLeftText(DUE, at("2027-01-09T00:00:00Z"))).toBe("Today.");
  });

  it("make one job an hour for each workspace", () => {
    const key = (iso: string, id = "w") => deletionJobKey(id, at(iso));
    expect(key("2027-01-07T05:00:00Z")).toBe(key("2027-01-07T05:59:59Z"));
    expect(key("2027-01-07T05:00:00Z")).not.toBe(key("2027-01-07T06:00:00Z"));
    expect(key("2027-01-07T05:00:00Z")).not.toBe(key("2027-01-07T05:00:00Z", "x"));
  });
});

it("takes the name of the workspace only as it is written", () => {
  expect(isWorkspaceName("Brightside Studio", "Brightside Studio")).toBe(true);
  for (const typed of ["brightside studio", "Brightside  Studio", " Brightside Studio", "", undefined, ["Brightside Studio"]]) {
    expect(isWorkspaceName(typed, "Brightside Studio")).toBe(false);
  }
});

describe("the emails", () => {
  it("say what was asked, by whom, the date, and where to cancel", () => {
    expect(plannedMail("Brightside Studio", "Asha Rao", DUE, LINK)).toEqual({
      subject: "Brightside Studio will be deleted on 7 January 2027",
      body: `Asha Rao asked to delete the workspace Brightside Studio on Open Task. On 7 January 2027, at about 10:30 IST, everything in it is deleted for everyone: tasks, files, clients and all accounts. That cannot be undone.

Until then everything works as before, and any Admin can cancel or export the data here:

${LINK}`,
    });
    expect(reminderMail("Brightside Studio", DUE, LINK)).toEqual({
      subject: "Tomorrow: Brightside Studio will be deleted",
      body: `The workspace Brightside Studio is deleted tomorrow, 7 January 2027, at about 10:30 IST, with everything in it. That cannot be undone.

This is the last reminder. To cancel, or to export the data first:

${LINK}`,
    });
  });

  it("say that it was cancelled, or done", () => {
    expect(cancelledMail("Brightside Studio", "Kabir Mehta")).toEqual({
      subject: "Brightside Studio will not be deleted",
      body: "Kabir Mehta cancelled the deletion of the workspace Brightside Studio. Nothing was deleted, and everything works as before.",
    });
    expect(deletedMail("Brightside Studio", "Asha Rao", PLANNED, DUE)).toEqual({
      subject: "Brightside Studio was deleted",
      body: `The workspace Brightside Studio and everything in it were deleted on 7 January 2027, as Asha Rao asked on 24 December 2026. Your account was deleted too.

Backups still hold the old data. Each one is deleted after about 30 days. You can use this email address to start a new workspace at any time.`,
    });
  });
});
