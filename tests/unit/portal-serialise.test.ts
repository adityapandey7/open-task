// S31: the portal DTOs name every field they send, the scope is read from the
// actor alone, and the role table agrees as a second layer.
import { describe, expect, it } from "vitest";
import { can } from "../../src/server/policy/permissions";
import {
  clientScope,
  requireClientActor,
} from "../../src/server/portal/scope";
import {
  clientStatus,
  portalComment,
  portalProjects,
  portalTask,
  portalVersions,
  UNNAMED,
} from "../../src/server/portal/serialise";
import type {
  ApprovalRecord,
  CommentRecord,
  DeliverableRecord,
  SharedTaskLine,
  StatusCategory,
  TaskRecord,
} from "../../src/server/data";

const person = {
  membershipId: "m1",
  name: "Arjun Mehta",
  email: "arjun@agency.example",
  deactivatedAt: null,
};

const task: TaskRecord = {
  id: "task-uuid",
  number: 7,
  title: "Banner set",
  description: "Three sizes",
  priority: "URGENT",
  visibility: "SHARED",
  startDate: new Date("2026-12-01"),
  dueDate: new Date("2026-12-15"),
  createdAt: new Date("2026-12-01T10:00:00Z"),
  version: 4,
  owner: person,
  assignedBy: person,
  status: { id: "s1", name: "Under review", category: "ACTIVE", role: "REVIEW", position: 3 },
  client: { id: "c1", name: "Acme", managerIds: ["m1"] },
  project: { id: "p1", name: "Spring launch" },
  watchers: [person],
  tags: [{ id: "t1", name: "internal-tag" }],
  parent: null,
  subtaskCount: 0,
  repeat: null,
  fromEmail: false,
  reportedDone: null,
};

const comment: CommentRecord = {
  id: "comment-uuid",
  body: "Looks good",
  visibility: "SHARED",
  viaLink: false,
  createdAt: new Date("2026-12-10T09:12:00Z"),
  author: person,
  authorRole: "MANAGER",
  mentions: [person],
};

const file: DeliverableRecord = {
  id: "d1",
  taskId: "task-uuid",
  kind: "FILE",
  url: null,
  fileName: "banner.pdf",
  size: 1234,
  storageKey: "secret/storage/key",
  addedById: "m1",
  version: 1,
  sharedAt: new Date("2026-12-09T10:30:00Z"),
  createdAt: new Date("2026-12-09T09:00:00Z"),
  addedBy: person,
  sourceMessage: null,
};

const link: DeliverableRecord = {
  ...file,
  id: "d2",
  kind: "LINK",
  url: "https://example.com/a/b",
  fileName: null,
  size: null,
  storageKey: null,
};

// The client wording of the review status, due date and project name; nothing
// that is only for staff. A new field fails these lists until someone decides.
describe("the portal DTO whitelists", () => {
  it("sends exactly these task fields", () => {
    expect(Object.keys(portalTask(task)).sort()).toEqual([
      "category",
      "description",
      "dueDate",
      "key",
      "project",
      "status",
      "title",
    ]);
    expect(portalTask(task)).toEqual({
      key: "T-7",
      title: "Banner set",
      description: "Three sizes",
      status: "In progress",
      category: "ACTIVE",
      dueDate: "2026-12-15",
      project: "Spring launch",
    });
  });

  it("sends exactly these comment fields, with a name and never an email", () => {
    expect(Object.keys(portalComment(comment, "viewer")).sort()).toEqual([
      "at",
      "author",
      "body",
      "byLink",
      "id",
      "mine",
      "side",
    ]);
    expect(portalComment(comment, "viewer").author).toBe("Arjun Mehta");
    expect(portalComment(comment, "viewer").byLink).toBe(false);
    expect(portalComment({ ...comment, viaLink: true }, "viewer").byLink).toBe(true);
    const unnamed = portalComment(
      { ...comment, author: { ...person, name: null } },
      "viewer",
    );
    expect(unnamed.author).toBe(UNNAMED);
    expect(JSON.stringify(unnamed)).not.toContain("@");
  });

  it("dates a comment by the workspace's clock, with no zone name (S106)", () => {
    const late = { ...comment, createdAt: new Date("2026-12-08T20:30:00Z") };
    expect(portalComment(late, "viewer").at).toBe("9 Dec 2026, 02:00");
  });

  it("says whose side a comment is on, and whether the viewer wrote it", () => {
    expect(portalComment(comment, "m1")).toMatchObject({
      side: "team",
      mine: true,
    });
    const colleague = portalComment(
      {
        ...comment,
        authorRole: "CLIENT",
        author: { ...person, membershipId: "client-2", name: "Daniel Okafor" },
      },
      "m1",
    );
    expect(colleague).toMatchObject({ side: "client", mine: false });
    expect(JSON.stringify(colleague)).not.toContain("client-2");
  });

  it("sends exactly these version fields", () => {
    const [shown] = portalVersions([file], [], "viewer");
    expect(Object.keys(shown).sort()).toEqual([
      "current",
      "decision",
      "id",
      "kind",
      "name",
      "sharedAt",
      "sharedBy",
      "size",
      "type",
      "version",
    ]);
    const [asLink] = portalVersions([link], [], "viewer");
    expect(Object.keys(asLink).sort()).toEqual([
      "current",
      "decision",
      "host",
      "id",
      "kind",
      "sharedAt",
      "sharedBy",
      "url",
      "version",
    ]);
    expect(shown).toMatchObject({
      version: 1,
      current: true,
      sharedBy: "Arjun Mehta",
      sharedAt: "9 Dec 2026, 16:00",
      decision: null,
    });
  });

  it("never lets a new record field through", () => {
    const grown = {
      ...task,
      costPerHour: 90,
      workloadHours: 12,
      internalNote: "do not tell",
    } as TaskRecord;
    expect(portalTask(grown)).toEqual(portalTask(task));
    const text = JSON.stringify([
      portalTask(grown),
      portalComment({ ...comment, internalNote: "x" } as CommentRecord, "v"),
      portalVersions([file, link], [], "viewer"),
    ]);
    for (const secret of [
      "storage/key",
      "arjun@agency.example",
      "internal-tag",
      "URGENT",
      "do not tell",
      "task-uuid",
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it("has no cost or workload field anywhere", () => {
    const keys = (value: unknown): string[] =>
      value && typeof value === "object"
        ? Object.entries(value).flatMap(([k, v]) => [k, ...keys(v)])
        : [];
    const all = [
      ...keys(portalTask(task)),
      ...keys(portalComment(comment, "viewer")),
      ...keys(portalVersions([file, link], [], "viewer")),
    ];
    for (const key of all) {
      expect(key).not.toMatch(
        /cost|price|rate|budget|workload|hours|estimate|effort|capacity|owner|assignee|priority|watcher|tag/i,
      );
    }
  });
});

describe("portalVersions (S34)", () => {
  const version = (n: number, shared: boolean): DeliverableRecord => ({
    ...file,
    id: `d${n}`,
    version: n,
    sharedAt: shared ? new Date(`2026-12-0${n}T11:00:00Z`) : null,
    fileName: `v${n}.pdf`,
  });
  const decided = (
    over: Partial<ApprovalRecord> & { deliverableId: string },
  ): ApprovalRecord => ({
    id: `a-${over.deliverableId}`,
    status: "APPROVED",
    requestedAt: new Date("2026-12-04T09:00:00Z"),
    requestedBy: person,
    decidedAt: new Date("2026-12-05T12:15:00Z"),
    decidedBy: { ...person, membershipId: "client-1", name: "Anita Rao", role: "CLIENT" },
    decidedVia: "PORTAL",
    note: null,
    supersededByVersion: null,
    settledAt: new Date("2026-12-05T12:15:00Z"),
    ...over,
  });

  it("leaves out versions that were not shared and keeps the gaps in the numbers", () => {
    const shown = portalVersions(
      [version(1, true), version(2, true), version(3, false), version(4, true)],
      [],
      "client-1",
    );
    expect(shown.map((v) => [v.version, v.current])).toEqual([
      [4, true],
      [2, false],
      [1, false],
    ]);
    expect(JSON.stringify(shown)).not.toContain("v3.pdf");
  });

  it("says nothing while no version was shared", () => {
    expect(portalVersions([version(1, false)], [], "client-1")).toEqual([]);
  });

  it("reads the viewer's own decisions as (you), a colleague's by name only", () => {
    const rows = [version(1, true), version(2, true)];
    const approvals = [
      decided({ deliverableId: "d1" }),
      decided({
        deliverableId: "d2",
        status: "CHANGES_REQUESTED",
        note: "Bigger headline",
        decidedBy: { ...person, membershipId: "client-2", name: "Vikram Nair", role: "CLIENT" },
      }),
    ];
    const [two, one] = portalVersions(rows, approvals, "client-1");
    expect(one.decision).toEqual({
      status: "approved",
      by: "Anita Rao",
      you: true,
      at: "5 Dec 2026, 17:45",
      note: null,
    });
    expect(two.decision).toMatchObject({
      status: "changes",
      by: "Vikram Nair",
      you: false,
      note: "Bigger headline",
    });
  });

  it("sends a pending request without who sent it, and a superseded one with the newer version", () => {
    const rows = [version(1, true), version(2, true)];
    const [two, one] = portalVersions(
      rows,
      [
        decided({ deliverableId: "d1", status: "SUPERSEDED", decidedAt: null, decidedBy: null, supersededByVersion: 2 }),
        decided({ deliverableId: "d2", status: "PENDING", decidedAt: null, decidedBy: null }),
      ],
      "client-1",
    );
    expect(one.decision).toEqual({ status: "superseded", byVersion: 2 });
    expect(two.decision).toEqual({
      status: "pending",
      sentAt: "4 Dec 2026, 14:30",
    });
    expect(JSON.stringify([one, two])).not.toContain("agency.example");
  });

  it("uses the newest request when a version was sent more than once", () => {
    const [only] = portalVersions(
      [version(1, true)],
      [
        decided({ id: "old", deliverableId: "d1", status: "CHANGES_REQUESTED", note: "x" }),
        decided({
          id: "new",
          deliverableId: "d1",
          requestedAt: new Date("2026-12-06T09:00:00Z"),
          status: "PENDING",
          decidedAt: null,
          decidedBy: null,
        }),
      ],
      "client-1",
    );
    expect(only.decision?.status).toBe("pending");
  });

  it("never names an unnamed decider by email", () => {
    const [only] = portalVersions(
      [version(1, true)],
      [decided({ deliverableId: "d1", decidedBy: { ...person, membershipId: "x", name: null, role: "ADMIN" } })],
      "client-1",
    );
    expect(only.decision).toMatchObject({ by: UNNAMED, you: false });
  });
});

describe("portalProjects (S33)", () => {
  const line = (
    number: number,
    over: Partial<SharedTaskLine> & { category?: StatusCategory } = {},
  ): SharedTaskLine => {
    const { category = "ACTIVE", ...rest } = over;
    return {
      number,
      title: `Task ${number}`,
      dueDate: null,
      status: { name: "In progress", category, role: null },
      project: null,
      awaiting: false,
      ...rest,
    };
  };
  const web = { id: "p-web", name: "Website redesign" };
  const mail = { id: "p-mail", name: "patient reminder emails" };

  it("groups by project A to Z ignoring case, with General last", () => {
    const projects = portalProjects([
      line(1),
      line(2, { project: web }),
      line(3, { project: mail }),
    ]);
    expect(projects.map((p) => p.name)).toEqual([
      "patient reminder emails",
      "Website redesign",
      null,
    ]);
  });

  it("puts open tasks by due date, undated after dated, Completed last", () => {
    const [only] = portalProjects([
      line(9, { project: web, category: "DONE", dueDate: new Date("2026-11-27") }),
      line(14, { project: web, dueDate: new Date("2026-12-16") }),
      line(20, { project: web }),
      line(12, { project: web, dueDate: new Date("2026-12-11") }),
      line(19, { project: web, dueDate: new Date("2026-12-07") }),
      line(21, { project: web }),
    ]);
    expect(only.tasks.map((t) => t.key)).toEqual([
      "T-19",
      "T-12",
      "T-14",
      "T-20",
      "T-21",
      "T-9",
    ]);
  });

  it("sends only the whitelisted line fields, with client status wording", () => {
    const [group] = portalProjects([
      line(5, {
        project: web,
        dueDate: new Date("2026-12-15"),
        status: { name: "Under review", category: "ACTIVE", role: "REVIEW" },
      }),
    ]);
    expect(group.tasks[0]).toEqual({
      key: "T-5",
      title: "Task 5",
      status: "In progress",
      category: "ACTIVE",
      dueDate: "2026-12-15",
    });
  });

  it("is empty when nothing is shared", () => {
    expect(portalProjects([])).toEqual([]);
  });
});

describe("client wording of a status", () => {
  it("shows the review status as In progress and others as they are", () => {
    expect(clientStatus({ name: "Under review", role: "REVIEW" })).toBe(
      "In progress",
    );
    expect(clientStatus({ name: "Changes requested", role: "CHANGES" })).toBe(
      "Changes requested",
    );
    expect(clientStatus({ name: "Completed", role: null })).toBe("Completed");
  });

  it("shows the client-review status as Awaiting your approval only while a request is pending (S35)", () => {
    const waiting = { name: "Waiting for client", role: "CLIENT_REVIEW" } as const;
    expect(clientStatus(waiting, true)).toBe("Awaiting your approval");
    expect(clientStatus(waiting, false)).toBe("Waiting for client");
    expect(clientStatus(waiting)).toBe("Waiting for client");
    // The pending flag changes nothing for any other status.
    expect(clientStatus({ name: "Completed", role: null }, true)).toBe("Completed");
    expect(clientStatus({ name: "Under review", role: "REVIEW" }, true)).toBe(
      "In progress",
    );
  });

  it("words a project line and a task by the pending request (S35)", () => {
    const [group] = portalProjects([
      {
        number: 7,
        title: "Homepage",
        dueDate: null,
        status: { name: "Waiting for client", category: "WAITING", role: "CLIENT_REVIEW" },
        project: null,
        awaiting: true,
      },
      {
        number: 8,
        title: "Banner",
        dueDate: null,
        status: { name: "Waiting for client", category: "WAITING", role: "CLIENT_REVIEW" },
        project: null,
        awaiting: false,
      },
    ]);
    expect(group.tasks.map((task) => task.status)).toEqual([
      "Awaiting your approval",
      "Waiting for client",
    ]);
  });
});

describe("clientScope", () => {
  const base = { workspaceId: "w1", clientId: "c1" };

  it("is the workspace and company of a client user", () => {
    expect(clientScope({ ...base, role: "CLIENT" })).toEqual(base);
  });

  it.each(["ADMIN", "MANAGER", "MEMBER", "GUEST"] as const)(
    "is null for a %s, even one that names a company",
    (role) => {
      expect(clientScope({ ...base, role })).toBeNull();
    },
  );

  it("is null for a client user without a company, and for nothing", () => {
    expect(clientScope({ workspaceId: "w1", role: "CLIENT" })).toBeNull();
    expect(
      clientScope({ workspaceId: "w1", role: "CLIENT", clientId: null }),
    ).toBeNull();
    expect(
      clientScope({ workspaceId: "w1", role: "CLIENT", clientId: "" }),
    ).toBeNull();
    expect(clientScope(null)).toBeNull();
    expect(clientScope(undefined)).toBeNull();
  });

  it("requireClientActor throws for anyone else", () => {
    const actor = { workspaceId: "w1", membershipId: "m1" } as const;
    expect(() => requireClientActor({ ...actor, role: "ADMIN" })).toThrow();
    expect(() => requireClientActor({ ...actor, role: "CLIENT" })).toThrow();
    expect(
      requireClientActor({ ...actor, role: "CLIENT", clientId: "c1" }).clientId,
    ).toBe("c1");
  });
});

describe("the CLIENT cells of the role table, with the facts S31 sets", () => {
  const client = { role: "CLIENT" } as const;

  it.each(["client.view", "project.view", "task.view", "comment.post"] as const)(
    "%s needs the own company and Shared",
    (action) => {
      expect(can(client, action, { ownCompany: true, sharedWithClient: true })).toBe(true);
      expect(can(client, action, { ownCompany: true })).toBe(false);
      expect(can(client, action, { sharedWithClient: true })).toBe(false);
      expect(can(client, action, {})).toBe(false);
    },
  );

  it("grants nothing about costs, settings, people or internal comments", () => {
    const facts = { ownCompany: true, sharedWithClient: true };
    for (const action of [
      "comment.viewInternal",
      "task.viewHistory",
      "task.editStatus",
      "settings.manage",
      "users.manage",
    ] as const) {
      expect(can(client, action, facts), action).toBe(false);
    }
  });
});
