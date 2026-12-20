// E09 S75: one row checked against the workspace's clients, people and statuses.
import { describe, expect, it } from "vitest";
import {
  checkImportRow,
  closestName,
  commonestFlag,
  firstAmbiguousDate,
  matchesFilter,
  readDate,
  splitTags,
  summarise,
  unknownGroups,
  type ImportLookups,
  type ImportSettings,
} from "../../src/lib/import-validate";

const lookups: ImportLookups = {
  clients: [
    { id: "c-north", name: "Northwind Foods", assigned: true },
    { id: "c-blue", name: "Bluebird Dental", assigned: true },
    { id: "c-lumen", name: "Lumen Cycles", assigned: false },
  ],
  projects: [
    { id: "p-email", name: "Email", clientId: "c-north" },
    { id: "p-web", name: "Website", clientId: "c-blue" },
  ],
  people: [
    { id: "m-neha", name: "Neha Iyer", email: "neha@example.test", clientIds: null },
    { id: "m-karan", name: "Karan Mehta", email: "karan@example.test", clientIds: ["c-north", "c-blue"] },
    { id: "m-twin1", name: "Alex Twin", email: "a1@example.test", clientIds: null },
    { id: "m-twin2", name: "Alex Twin", email: "a2@example.test", clientIds: null },
  ],
  statuses: [
    { id: "s-todo", name: "Not started" },
    { id: "s-doing", name: "In progress" },
  ],
  defaultStatusId: "s-todo",
  importer: { id: "m-admin", name: "Priya Nair" },
  limited: false,
};

const COLUMNS = ["title", "client", "project", "owner", "status", "priority", "startDate", "dueDate", "tags", "description"] as const;
const settings = (over: Partial<ImportSettings> = {}): ImportSettings => ({
  mapping: [...COLUMNS],
  dateOrder: "dmy",
  fixes: [],
  ...over,
});
const row = (cells: Partial<Record<(typeof COLUMNS)[number], string>>) => ({
  rowNumber: 1,
  cells: COLUMNS.map((c) => cells[c] ?? ""),
});
const check = (
  cells: Partial<Record<(typeof COLUMNS)[number], string>>,
  s = settings(),
  l = lookups,
) => checkImportRow(row(cells), s, l);

describe("a good row", () => {
  it("becomes a task with ids, defaults and no problem", () => {
    const result = check({
      title: "  Draft Q1 newsletter ",
      client: "northwind foods",
      project: "EMAIL",
      owner: "Neha Iyer",
      status: "in progress",
      priority: "high",
      startDate: "2027-01-10",
      dueDate: "15 Jan 2027",
      tags: "email, q1, EMAIL",
      description: "Send after approval",
    });
    expect(result.state).toBe("ready");
    expect(result.problems).toEqual([]);
    expect(result.reason).toBeNull();
    expect(result.task).toEqual({
      title: "Draft Q1 newsletter",
      description: "Send after approval",
      clientId: "c-north",
      projectId: "p-email",
      ownerId: "m-neha",
      statusId: "s-doing",
      priority: "HIGH",
      startDate: "2027-01-10",
      dueDate: "2027-01-15",
      tags: ["email", "q1"],
    });
    expect(result.shown.client).toBe("Northwind Foods");
    expect(result.shown.dueDate).toBe("15 Jan 2027");
  });

  it("uses the importer, the first status and Medium when the cells are empty or unmapped", () => {
    const result = checkImportRow({ rowNumber: 4, cells: ["Only a title"] }, settings({ mapping: ["title"] }), lookups);
    expect(result.task).toMatchObject({
      title: "Only a title",
      clientId: null,
      projectId: null,
      ownerId: "m-admin",
      statusId: "s-todo",
      priority: "MEDIUM",
      startDate: null,
      dueDate: null,
      tags: [],
    });
  });
});

describe("flags", () => {
  it("an unknown client names the closest known one", () => {
    const result = check({ title: "t", client: "Bluebrd Dental" });
    expect(result.state).toBe("flagged");
    expect(result.task).toBeNull();
    expect(result.problems[0]).toMatchObject({
      field: "client",
      code: "client-unknown",
      text: 'Unknown client "Bluebrd Dental". Closest: Bluebird Dental.',
      unknown: { kind: "client", value: "Bluebrd Dental" },
    });
    expect(result.reason).toBe('Unknown client "Bluebrd Dental". Closest: Bluebird Dental.');
    expect(check({ title: "t", client: "Zzzzzz" }).problems[0].text).toBe('Unknown client "Zzzzzz".');
  });

  it("an unknown person, status and project", () => {
    expect(check({ title: "t", owner: "Sam Okafor" }).problems[0].text).toBe(
      'Unknown person "Sam Okafor". Not a member of this workspace.',
    );
    expect(check({ title: "t", status: "Pending review" }).problems[0].text).toBe(
      'Unknown status "Pending review". Your statuses: Not started, In progress.',
    );
    expect(check({ title: "t", client: "Northwind Foods", project: "Website" }).problems[0]).toMatchObject({
      code: "project-unknown",
      text: 'Unknown project "Website" for Northwind Foods.',
    });
    expect(check({ title: "t", project: "Email" }).problems[0].code).toBe("project-no-client");
  });

  it("a person is found by email too, and two of one name need the email", () => {
    expect(check({ title: "t", owner: "NEHA@example.test" }).task?.ownerId).toBe("m-neha");
    expect(check({ title: "t", owner: "alex twin" }).problems[0].code).toBe("person-twice");
    expect(check({ title: "t", owner: "a2@example.test" }).task?.ownerId).toBe("m-twin2");
  });

  it("a Manager owner must be assigned to the row's client", () => {
    expect(check({ title: "t", client: "Northwind Foods", owner: "Karan Mehta" }).task?.ownerId).toBe("m-karan");
    expect(check({ title: "t", client: "Lumen Cycles", owner: "Karan Mehta" }).problems.map((p) => p.code)).toContain(
      "person-scope",
    );
    expect(check({ title: "t", owner: "Karan Mehta" }).problems[0].code).toBe("person-scope");
  });

  it("a missing title, an over-long title and description, an over-long tag", () => {
    expect(check({ client: "Northwind Foods" }).problems[0]).toMatchObject({
      code: "title-missing",
      text: "Missing title. Every task needs one.",
    });
    expect(check({ title: "x".repeat(201) }).problems[0].text).toBe("Title is 201 characters. Use 200 or fewer.");
    expect(check({ title: "x".repeat(200) }).state).toBe("ready");
    expect(check({ title: "t", description: "d".repeat(10_001) }).problems[0].code).toBe("description-long");
    expect(check({ title: "t", tags: `${"x".repeat(31)}, ok` }).problems[0].code).toBe("tag-long");
  });

  it("characters that cannot be stored", () => {
    expect(check({ title: "bad\u0000title" }).problems[0].code).toBe("bad-characters");
    expect(check({ title: "lone \ud800 surrogate" }).problems[0].code).toBe("bad-characters");
  });

  it("every problem of a row is listed, and flags decide the reason", () => {
    const result = check({ title: "", client: "Nope", status: "Nope", priority: "Whenever" });
    expect(result.problems.map((p) => p.code)).toEqual([
      "client-unknown",
      "status-unknown",
      "priority-unknown",
      "title-missing",
    ]);
    expect(result.state).toBe("flagged");
    expect(result.reason).not.toContain("Whenever");
  });

  it("a Manager's rows need an assigned client", () => {
    const limited = { ...lookups, limited: true };
    expect(check({ title: "t", client: "Lumen Cycles" }, settings(), limited).problems[0]).toMatchObject({
      code: "client-unassigned",
      text: "Not assigned to you. Ask an Admin to import this client.",
    });
    expect(check({ title: "t" }, settings(), limited).problems[0].code).toBe("client-required");
    expect(check({ title: "t", client: "Bluebird Dental" }, settings(), limited).state).toBe("ready");
    // Never suggests a client the Manager may not use.
    expect(check({ title: "t", client: "Lumen Cycle" }, settings(), limited).problems[0].code).toBe("client-unknown");
    expect(check({ title: "t", client: "Lumen Cycle" }, settings(), limited).problems[0].text).not.toContain("Closest");
  });
});

describe("warnings", () => {
  it("an unrecognised priority uses Medium and the row is still imported", () => {
    const result = check({ title: "t", priority: "Critical" });
    expect(result.state).toBe("warning");
    expect(result.task?.priority).toBe("MEDIUM");
    expect(result.problems[0]).toMatchObject({ level: "warn", field: "priority" });
    expect(result.reason).toBe('Priority "Critical" is not recognised, so Medium is used. The row is still imported.');
  });

  it("knows Low, Medium, Med, High and Urgent in any case", () => {
    for (const [word, value] of [["LOW", "LOW"], ["med", "MEDIUM"], ["High", "HIGH"], ["urgent", "URGENT"]] as const) {
      expect(check({ title: "t", priority: word }).task?.priority).toBe(value);
    }
  });
});

describe("dates", () => {
  it("reads the common forms", () => {
    expect(readDate("2027-01-15", "dmy")).toEqual({ ok: true, iso: "2027-01-15", ambiguous: false });
    expect(readDate("2027-01-15 09:30", "dmy")).toMatchObject({ ok: true, iso: "2027-01-15" });
    expect(readDate("2027-01-15T09:30:00Z", "dmy")).toMatchObject({ ok: true, iso: "2027-01-15" });
    expect(readDate("15 Jan 2027", "dmy")).toMatchObject({ iso: "2027-01-15" });
    expect(readDate("15th January 2027", "dmy")).toMatchObject({ iso: "2027-01-15" });
    expect(readDate("Jan 15, 2027", "dmy")).toMatchObject({ iso: "2027-01-15" });
    expect(readDate("15/01/2027", "dmy")).toMatchObject({ iso: "2027-01-15", ambiguous: false });
    expect(readDate("15.01.27", "dmy")).toMatchObject({ iso: "2027-01-15" });
  });

  it("03/04/2027 reads two ways, by the order chosen", () => {
    expect(readDate("03/04/2027", "dmy")).toEqual({ ok: true, iso: "2027-04-03", ambiguous: true });
    expect(readDate("03/04/2027", "mdy")).toEqual({ ok: true, iso: "2027-03-04", ambiguous: true });
    expect(readDate("12/12/2027", "dmy")).toMatchObject({ ambiguous: false });
    expect(readDate("13/04/2027", "mdy")).toMatchObject({ ok: false });
    expect(firstAmbiguousDate(["2027-01-15", "13/01/2027", "03/04/2027"])).toBe("03/04/2027");
    expect(firstAmbiguousDate(["2027-01-15", "13/01/2027"])).toBeNull();
  });

  it("flags a day that does not exist, and says which", () => {
    const result = check({ title: "t", dueDate: "31/02/2027" });
    expect(result.problems[0]).toMatchObject({
      code: "date-invalid",
      field: "dueDate",
      text: 'Invalid date "31/02/2027". There is no 31 February.',
    });
    expect(readDate("29/02/2027", "dmy")).toEqual({ ok: false, why: "There is no 29 February in 2027." });
    expect(readDate("29/02/2028", "dmy")).toMatchObject({ ok: true });
    expect(readDate("tomorrow", "dmy")).toEqual({ ok: false, why: "Use a date such as 2027-01-15." });
    expect(readDate("1850-01-01", "dmy")).toMatchObject({ ok: false });
  });

  it("flags a due date before the start date, and accepts the same day", () => {
    const reversed = check({ title: "t", startDate: "2027-02-01", dueDate: "2027-01-31" });
    expect(reversed.problems[0]).toMatchObject({ code: "dates-reversed", field: "dueDate" });
    expect(check({ title: "t", startDate: "2027-02-01", dueDate: "2027-02-01" }).state).toBe("ready");
  });
});

describe("fixes", () => {
  it("point a value at an existing record, case and spacing aside, and still obey the Manager limit", () => {
    const fixes: ImportSettings["fixes"] = [
      { field: "client", value: "bluebrd dental", id: "c-blue" },
      { field: "person", value: "sam okafor", id: "m-neha" },
      { field: "status", value: "pending review", id: "s-doing" },
    ];
    const result = check({ title: "t", client: " Bluebrd   Dental", owner: "SAM OKAFOR", status: "Pending review" }, settings({ fixes }));
    expect(result.state).toBe("ready");
    expect(result.task).toMatchObject({ clientId: "c-blue", ownerId: "m-neha", statusId: "s-doing" });
    const limited = { ...lookups, limited: true };
    const to = (id: string) => [{ field: "client" as const, value: "x", id }];
    expect(check({ title: "t", client: "X" }, settings({ fixes: to("c-lumen") }), limited).problems[0].code).toBe("client-unassigned");
    // An id that is not this workspace's is no fix at all.
    expect(check({ title: "t", client: "X" }, settings({ fixes: to("elsewhere") })).problems[0].code).toBe("client-unknown");
  });
});

describe("the summary", () => {
  const rows = [
    check({ title: "ok" }),
    check({ title: "warn", priority: "Critical" }),
    check({ title: "bad", client: "Nope" }),
    check({ title: "bad too", client: "Nope" }),
    check({ title: "worse", status: "Nope", client: "Zed" }),
  ];
  it("counts ready (warnings included), flagged and warnings", () => {
    expect(summarise(rows)).toEqual({ rows: 5, ready: 2, flagged: 3, warnings: 1 });
    expect(summarise([])).toEqual({ rows: 0, ready: 0, flagged: 0, warnings: 0 });
  });
  it("filters", () => {
    const n = (f: Parameters<typeof matchesFilter>[1]) => rows.filter((r) => matchesFilter(r, f)).length;
    expect([n("all"), n("flagged"), n("ready"), n("warnings")]).toEqual([5, 3, 2, 1]);
  });
  it("groups the unknown values once each, commonest first", () => {
    expect(unknownGroups(rows)).toEqual([
      { kind: "client", value: "Nope", rows: 2 },
      { kind: "status", value: "Nope", rows: 1 },
      { kind: "client", value: "Zed", rows: 1 },
    ]);
    expect(commonestFlag(rows)?.code).toBe("client-unknown");
    expect(commonestFlag([rows[0]])).toBeNull();
  });
});

describe("helpers", () => {
  it("closestName", () => {
    expect(closestName("bluebrd dental", ["Bluebird Dental", "Northwind Foods"])).toBe("Bluebird Dental");
    expect(closestName("qqq", ["Bluebird Dental"])).toBeNull();
    expect(closestName("x", [])).toBeNull();
  });
  it("splitTags", () => {
    expect(splitTags(" a, b ,,A,  c  d ")).toEqual(["a", "b", "c d"]);
    expect(splitTags("")).toEqual([]);
  });
});
