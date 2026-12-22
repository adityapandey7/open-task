// S39: the Activity log's whitelist, windows, wording, ordering and paging. The
// rules are checked on the full feed in tests/support/portal-feed-full.ts, which
// the app's query must equal (S117: tests/integration/portal-activity-paging).
import { describe, expect, it } from "vitest";
import {
  ACTIVITY_PAGE,
  formatCursor,
  groupByDay,
  parseCursor,
  whenOf,
} from "../../src/lib/portal-activity";
import type { PortalFeedRow } from "../../src/server/data";
import { portalActivity, statusWording } from "../../src/server/portal/serialise";
import { fullFeedPage, type PortalFeedSource } from "../support/portal-feed-full";

const NOW = new Date("2026-12-09T08:00:00Z");
const at = (iso: string) => new Date(iso);
let seq = 0;
const uuid = () => {
  seq += 1;
  return `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
};

const STATUSES = [
  { name: "Not started", role: null },
  { name: "In progress", role: null },
  { name: "Under review", role: "REVIEW" as const },
  { name: "Waiting for client", role: "CLIENT_REVIEW" as const },
  { name: "Changes requested", role: "CHANGES" as const },
  { name: "Completed", role: null },
];

const VIEWER = "m-viewer";
const person = (membershipId: string, name: string | null) => ({
  membershipId,
  name,
});
const NEHA = person("m-neha", "Neha Iyer");

function empty(): PortalFeedSource {
  return { tasks: [], entries: [], comments: [], versions: [], approvals: [] };
}

function entry(
  taskId: string,
  field: string,
  oldValue: string | null,
  newValue: string | null,
  when: string,
  actor = NEHA,
  sequence = 0,
): PortalFeedSource["entries"][number] {
  return {
    id: uuid(),
    taskId,
    field,
    oldValue,
    newValue,
    createdAt: at(when),
    sequence,
    actor,
  };
}

const task = (id: string, number: number, title: string, created = "2026-11-01T09:00:00Z") => ({
  id,
  number,
  title,
  createdAt: at(created),
});

function build(source: PortalFeedSource, cursor = null as ReturnType<typeof parseCursor>) {
  return fullFeedPage(source, STATUSES, VIEWER, NOW, cursor);
}

describe("the times of the log", () => {
  it("are in India Standard Time, 12-hour, with Today and Yesterday named", () => {
    expect(whenOf(at("2026-12-09T10:42:00Z"), NOW)).toEqual({
      at: "2026-12-09T16:12+05:30",
      day: "2026-12-09",
      dayLabel: "Wed 9 Dec",
      dayNote: "Today",
      time: "4:12 pm",
    });
    expect(whenOf(at("2026-12-08T05:35:00Z"), NOW)).toMatchObject({
      time: "11:05 am",
      dayNote: "Yesterday",
    });
    expect(whenOf(at("2026-12-04T11:50:00Z"), NOW)).toMatchObject({
      dayLabel: "Fri 4 Dec",
      dayNote: null,
    });
  });

  it("change day at midnight in India, not in UTC", () => {
    expect(whenOf(at("2026-12-08T18:29:59Z"), NOW)).toMatchObject({
      day: "2026-12-08",
      time: "11:59 pm",
    });
    expect(whenOf(at("2026-12-08T18:30:00Z"), NOW)).toMatchObject({
      day: "2026-12-09",
      time: "12:00 am",
      dayNote: "Today",
    });
    // Noon is 12 pm, and the first hour after midnight is 12 am.
    expect(whenOf(at("2026-12-09T06:30:00Z"), NOW).time).toBe("12:00 pm");
  });

  it("carry the year when it is not this year's", () => {
    expect(whenOf(at("2025-12-30T10:00:00Z"), NOW).dayLabel).toBe("Tue 30 Dec 2025");
  });
});

describe("the cursor", () => {
  it("round-trips and refuses everything else", () => {
    const cursor = { ms: 1_765_000_000_000, rank: 3, id: uuid() };
    expect(parseCursor(formatCursor(cursor))).toEqual(cursor);
    for (const bad of [
      undefined,
      null,
      "",
      "not a cursor",
      "1:9:" + uuid(),
      "1:1:../../etc",
      "1:1:00000000-0000-4000-8000-00000000ABCD",
      "1:1:" + uuid() + " OR 1=1",
      42,
      { toString: () => formatCursor(cursor) },
      [formatCursor(cursor)],
    ]) {
      expect(parseCursor(bad), String(bad)).toBeNull();
    }
  });
});

describe("the log's whitelist", () => {
  const T = uuid();

  function everything(): PortalFeedSource {
    return {
      tasks: [task(T, 12, "Homepage design, round 2")],
      entries: [
        entry(T, "visibility", "INTERNAL", "SHARED", "2026-11-30T06:40:00Z"),
        entry(T, "status", "In progress", "Waiting for client", "2026-12-08T13:01:00Z"),
        // Not on the whitelist, whatever they say:
        entry(T, "owner", "m1", "m-secret-assignee", "2026-12-01T10:00:00Z"),
        entry(T, "priority", "LOW", "URGENT", "2026-12-01T10:01:00Z"),
        entry(T, "description", null, "SECRET internal brief", "2026-12-01T10:02:00Z"),
        entry(T, "comment", null, "INTERNAL", "2026-12-01T10:03:00Z"),
        entry(T, "approval", null, "sent:3", "2026-12-08T13:01:00Z"),
        entry(T, "watcher", null, "m-secret-watcher", "2026-12-01T10:04:00Z"),
        entry(T, "dueDate", null, "2026-12-30", "2026-12-01T10:05:00Z"),
      ],
      comments: [
        {
          id: uuid(),
          taskId: T,
          createdAt: at("2026-12-09T10:42:00Z"),
          author: person("m-karan", "Karan Malhotra"),
        },
      ],
      versions: [
        { id: uuid(), taskId: T, version: 1, sharedAt: at("2026-11-30T06:45:00Z") },
        { id: uuid(), taskId: T, version: 3, sharedAt: at("2026-12-08T13:00:00Z") },
      ],
      approvals: [
        {
          id: uuid(),
          taskId: T,
          status: "CHANGES_REQUESTED",
          requestedAt: at("2026-12-02T11:00:00Z"),
          decidedAt: at("2026-12-04T11:50:00Z"),
          version: 2,
          decidedBy: person("m-anita", "Anita Rao"),
        },
        {
          id: uuid(),
          taskId: T,
          status: "PENDING",
          requestedAt: at("2026-12-08T13:01:00Z"),
          decidedAt: null,
          version: 3,
          decidedBy: null,
        },
      ],
    };
  }

  it("says only the six kinds of thing, in a fixed shape (DTO snapshot)", () => {
    const { events, next } = build(everything());
    expect(next).toBeNull();
    expect(events.map(({ id, ...rest }) => ({ ...rest, id: id.split("-")[0] }))).toEqual([
      {
        id: "comment",
        kind: "comment",
        at: "2026-12-09T16:12+05:30",
        day: "2026-12-09",
        dayLabel: "Wed 9 Dec",
        dayNote: "Today",
        time: "4:12 pm",
        by: { name: "Karan Malhotra", you: false },
        key: "T-12",
        title: "Homepage design, round 2",
        version: null,
        status: null,
      },
      {
        id: "status",
        kind: "status",
        at: "2026-12-08T18:31+05:30",
        day: "2026-12-08",
        dayLabel: "Tue 8 Dec",
        dayNote: "Yesterday",
        time: "6:31 pm",
        by: null,
        key: "T-12",
        title: "Homepage design, round 2",
        version: null,
        status: "Awaiting your approval",
      },
      {
        id: "version",
        kind: "version",
        at: "2026-12-08T18:30+05:30",
        day: "2026-12-08",
        dayLabel: "Tue 8 Dec",
        dayNote: "Yesterday",
        time: "6:30 pm",
        by: null,
        key: "T-12",
        title: "Homepage design, round 2",
        version: 3,
        status: null,
      },
      {
        id: "changes",
        kind: "changes",
        at: "2026-12-04T17:20+05:30",
        day: "2026-12-04",
        dayLabel: "Fri 4 Dec",
        dayNote: null,
        time: "5:20 pm",
        by: { name: "Anita Rao", you: false },
        key: "T-12",
        title: "Homepage design, round 2",
        version: 2,
        status: null,
      },
      {
        id: "version",
        kind: "version",
        at: "2026-11-30T12:15+05:30",
        day: "2026-11-30",
        dayLabel: "Mon 30 Nov",
        dayNote: null,
        time: "12:15 pm",
        by: null,
        key: "T-12",
        title: "Homepage design, round 2",
        version: 1,
        status: null,
      },
      {
        id: "shared",
        kind: "shared",
        at: "2026-11-30T12:10+05:30",
        day: "2026-11-30",
        dayLabel: "Mon 30 Nov",
        dayNote: null,
        time: "12:10 pm",
        by: { name: "Neha Iyer", you: false },
        key: "T-12",
        title: "Homepage design, round 2",
        version: null,
        status: null,
      },
    ]);
    // Every event has exactly these fields: nothing else can ride along.
    for (const event of events) {
      expect(Object.keys(event).sort()).toEqual([
        "at",
        "by",
        "day",
        "dayLabel",
        "dayNote",
        "id",
        "key",
        "kind",
        "status",
        "time",
        "title",
        "version",
      ]);
    }
  });

  it("never lets an assignee, priority, description, internal comment, watcher or due date through", () => {
    const text = JSON.stringify(build(everything()));
    for (const secret of [
      "m-secret-assignee",
      "URGENT",
      "SECRET internal brief",
      "m-secret-watcher",
      "2026-12-30",
      "sent:3",
      "INTERNAL",
    ]) {
      expect(text, secret).not.toContain(secret);
    }
  });

  it("names a person only by name, and the viewer as the viewer", () => {
    const source = everything();
    source.approvals[0].decidedBy = person(VIEWER, "Priya Raman");
    source.comments.push({
      id: uuid(),
      taskId: T,
      createdAt: at("2026-12-09T09:00:00Z"),
      author: person("m-unknown", null),
    });
    const { events } = build(source);
    const changes = events.find((event) => event.kind === "changes");
    expect(changes?.by).toEqual({ name: "Priya Raman", you: true });
    expect(events.find((e) => e.by?.name === "Team member")).toBeTruthy();
    expect(JSON.stringify(events)).not.toContain("@");
  });

  it("starts at the first sharing: nothing earlier, though it exists", () => {
    const source = everything();
    source.entries.push(
      entry(T, "status", "Not started", "In progress", "2026-11-20T00:00:00Z"),
      entry(T, "status", "In progress", "Under review", "2026-11-29T00:00:00Z"),
      entry(T, "status", "Under review", "Completed", "2026-11-29T05:00:00Z"),
    );
    const { events } = build(source);
    expect(events.at(-1)).toMatchObject({ kind: "shared", day: "2026-11-30" });
    expect(events.filter((e) => e.day < "2026-11-30")).toEqual([]);
  });

  it("leaves out what happened while the task was Internal again, and resumes when shared", () => {
    const source = everything();
    source.entries.push(
      entry(T, "visibility", "SHARED", "INTERNAL", "2026-12-05T00:00:00Z"),
      entry(T, "status", "In progress", "Completed", "2026-12-06T00:00:00Z"),
      entry(T, "visibility", "INTERNAL", "SHARED", "2026-12-07T00:00:00Z"),
    );
    const { events } = build(source);
    // The two sharings, in separate windows; nothing on 5 to 7 Dec but them.
    expect(events.filter((e) => e.kind === "shared").map((e) => e.day)).toEqual([
      "2026-12-07",
      "2026-11-30",
    ]);
    expect(events.some((e) => e.status === "Completed")).toBe(false);
    expect(events.filter((e) => e.day === "2026-12-06")).toEqual([]);
  });

  it("words the status as a client reads it and drops internal churn", () => {
    const source = everything();
    source.entries.push(
      // Internal review reads as "In progress": In progress -> Under review is not news.
      entry(T, "status", "In progress", "Under review", "2026-12-03T00:00:00Z"),
      entry(T, "status", "Under review", "In progress", "2026-12-03T01:00:00Z"),
      entry(T, "status", "Under review", "Completed", "2026-12-03T02:00:00Z"),
      // Moved by hand to the client-review status without a request: its own name.
      entry(T, "status", "Completed", "Waiting for client", "2026-12-03T03:00:00Z"),
      // A status the workspace has since renamed: the name as it was.
      entry(T, "status", "Completed", "Gone status", "2026-12-03T04:00:00Z"),
      // Creation is not a change.
      entry(T, "status", null, "Not started", "2026-12-03T05:00:00Z"),
    );
    const said = build(source)
      .events.filter((event) => event.kind === "status")
      .map((event) => event.status);
    expect(said).toEqual([
      "Awaiting your approval", // 8 Dec, sent together with a request
      "Gone status",
      "Waiting for client",
      "Completed",
    ]);
  });

  it("lists a task shared with no log entry from when it was created, with no 'shared' row", () => {
    const source = empty();
    const id = uuid();
    source.tasks.push(task(id, 5, "Unlogged", "2026-12-01T00:00:00Z"));
    source.versions.push({ id: uuid(), taskId: id, version: 1, sharedAt: at("2026-12-02T00:00:00Z") });
    source.entries.push(
      entry(id, "status", "Not started", "In progress", "2026-12-03T00:00:00Z"),
    );
    const { events } = build(source);
    expect(events.map((e) => e.kind)).toEqual(["status", "version"]);
    expect(events[1].version).toBe(1);
  });

  it("is empty for a company with nothing shared", () => {
    expect(build(empty())).toEqual({ events: [], next: null });
  });
});

describe("ordering and paging", () => {
  it("puts events of one moment in the order they happen, newest first", () => {
    const T = uuid();
    const moment = "2026-12-08T13:01:00Z";
    const source: PortalFeedSource = {
      tasks: [task(T, 1, "One")],
      entries: [
        entry(T, "visibility", "INTERNAL", "SHARED", moment, NEHA, 1),
        entry(T, "status", "In progress", "Waiting for client", moment, NEHA, 2),
      ],
      comments: [],
      versions: [{ id: uuid(), taskId: T, version: 1, sharedAt: at(moment) }],
      approvals: [
        {
          id: uuid(),
          taskId: T,
          status: "PENDING",
          requestedAt: at(moment),
          decidedAt: null,
          version: 1,
          decidedBy: null,
        },
      ],
    };
    expect(build(source).events.map((e) => e.kind)).toEqual([
      "status",
      "version",
      "shared",
    ]);
  });

  it("pages by 50 with a cursor, without a gap or a repeat, even at one moment", () => {
    const T = uuid();
    const source: PortalFeedSource = {
      tasks: [task(T, 1, "Busy")],
      entries: [entry(T, "visibility", "INTERNAL", "SHARED", "2026-11-01T00:00:00Z")],
      comments: Array.from({ length: 120 }, (_, n) => ({
        id: uuid(),
        taskId: T,
        // Pairs of comments at the very same instant.
        createdAt: new Date(Date.UTC(2026, 10, 2) + Math.floor(n / 2) * 60_000),
        author: NEHA,
      })),
      versions: [],
      approvals: [],
    };
    const seen: string[] = [];
    let cursor: ReturnType<typeof parseCursor> = null;
    const sizes: number[] = [];
    for (let i = 0; i < 5; i++) {
      const page = build(source, cursor);
      sizes.push(page.events.length);
      seen.push(...page.events.map((e) => e.id));
      if (!page.next) break;
      cursor = parseCursor(page.next);
      expect(cursor).not.toBeNull();
    }
    expect(sizes).toEqual([ACTIVITY_PAGE, ACTIVITY_PAGE, 21]);
    expect(new Set(seen).size).toBe(121);
    expect(seen.at(-1)?.startsWith("shared-")).toBe(true);
  });

  it("answers an empty page for a cursor older than everything", () => {
    const T = uuid();
    const source: PortalFeedSource = {
      ...empty(),
      tasks: [task(T, 1, "One")],
      entries: [entry(T, "visibility", "INTERNAL", "SHARED", "2026-11-01T00:00:00Z")],
    };
    expect(build(source, { ms: 1, rank: 1, id: uuid() })).toEqual({ events: [], next: null });
  });
});

describe("a page from the query's rows (S117)", () => {
  const row = (kind: PortalFeedRow["kind"], more: Partial<PortalFeedRow> = {}): PortalFeedRow => ({
    kind,
    id: uuid(),
    at: at("2026-12-09T10:42:00Z"),
    number: 12,
    title: "Homepage design",
    personId: null,
    personName: null,
    version: null,
    status: null,
    ...more,
  });

  it("names every field itself, so that nothing else of a row can ride along", () => {
    const extra = { ...row("comment", { personId: "m-neha", personName: " Neha Iyer " }), email: "neha@example.test" };
    const { events } = portalActivity([extra], VIEWER, NOW, 50);
    expect(events).toEqual([
      {
        id: `comment-${extra.id}`,
        kind: "comment",
        at: "2026-12-09T16:12+05:30",
        day: "2026-12-09",
        dayLabel: "Wed 9 Dec",
        dayNote: "Today",
        time: "4:12 pm",
        by: { name: "Neha Iyer", you: false },
        key: "T-12",
        title: "Homepage design",
        version: null,
        status: null,
      },
    ]);
  });

  it("names who shared, decided or commented, the viewer as the viewer, and nobody else", () => {
    const by = (kind: PortalFeedRow["kind"], more?: Partial<PortalFeedRow>) =>
      portalActivity([row(kind, more)], VIEWER, NOW, 50).events[0].by;
    for (const kind of ["shared", "approved", "changes", "comment"] as const) {
      expect(by(kind, { personId: VIEWER, personName: "Priya Raman" })).toEqual({ name: "Priya Raman", you: true });
      expect(by(kind, { personId: "m1", personName: " " })).toEqual({ name: "Team member", you: false });
      expect(by(kind)).toEqual({ name: "Team member", you: false });
    }
    expect(by("version")).toBeNull();
    expect(by("status")).toBeNull();
  });

  it("gives a cursor for the last event shown, only when there is a row beyond the page", () => {
    const rows = [row("status", { status: "Completed" }), row("changes", { version: 2 }), row("version", { version: 2 })];
    const page = portalActivity(rows, VIEWER, NOW, 2);
    expect(page.events.map((event) => event.kind)).toEqual(["status", "changes"]);
    expect(page.next).toBe(`${rows[1].at.getTime()}:3:${rows[1].id}`);
    expect(portalActivity(rows, VIEWER, NOW, 3).next).toBeNull();
    expect(portalActivity([], VIEWER, NOW, 2)).toEqual({ events: [], next: null });
  });

  it("gives the query the client's words for each status, never the internal review's name", () => {
    expect(STATUSES.map(statusWording).filter((s) => s.said !== s.name || s.awaiting !== s.name)).toEqual([
      { name: "Under review", said: "In progress", awaiting: "In progress" },
      { name: "Waiting for client", said: "Waiting for client", awaiting: "Awaiting your approval" },
    ]);
  });
});

describe("grouping by day", () => {
  it("puts consecutive events of one day under one heading, across pages", () => {
    const T = uuid();
    const source: PortalFeedSource = {
      tasks: [task(T, 1, "One")],
      entries: [entry(T, "visibility", "INTERNAL", "SHARED", "2026-12-08T05:00:00Z")],
      comments: [
        { id: uuid(), taskId: T, createdAt: at("2026-12-08T06:00:00Z"), author: NEHA },
        { id: uuid(), taskId: T, createdAt: at("2026-12-09T06:00:00Z"), author: NEHA },
      ],
      versions: [],
      approvals: [],
    };
    const groups = groupByDay(build(source).events);
    expect(groups.map((g) => [g.day, g.note, g.events.length])).toEqual([
      ["2026-12-09", "Today", 1],
      ["2026-12-08", "Yesterday", 2],
    ]);
  });
});
