// S12 and S13: client companies, Manager assignment and projects.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  forWorkspace,
  NameTakenError,
  NotFoundError,
  TenantGuardError,
} from "../../src/server/data";
import { withTenantGuard } from "../../src/server/data/guard";
import { createDbClient } from "../../src/server/db";
import {
  createClient,
  getClient,
  listClients,
  listManagerChoices,
  updateClient,
} from "../../src/server/work/clients";
import type { WorkActor } from "../../src/server/work/actor";
import {
  addProject,
  getProject,
  listClientProjects,
  listProjects,
} from "../../src/server/work/projects";
import { companyFor } from "../support/client-user";
import { seedTwoWorkspaces } from "../support/isolation";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

// Its own database: other test files compare every membership while they run.
const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
const guarded = withTenantGuard(db);
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
});

type Role = WorkActor["role"];

async function person(
  workspaceId: string,
  role: Role,
  name: string = role,
): Promise<WorkActor> {
  const user = await db.user.create({
    data: { email: `${randomUUID()}@example.test`, name },
  });
  const { id } = await db.membership.create({
    data: {
      workspaceId,
      userId: user.id,
      role,
      clientId: await companyFor(db, workspaceId, role),
    },
  });
  return { workspaceId, membershipId: id, role };
}

/** Two workspaces, each with an Admin, two Managers, a client and a project. */
async function world() {
  const seeded = await seedTwoWorkspaces(db);
  const build = async ({
    workspaceId,
    membershipId,
  }: typeof seeded.a) => {
    const admin: WorkActor = { workspaceId, membershipId, role: "ADMIN" };
    const arjun = await person(workspaceId, "MANAGER", "Arjun");
    const rahul = await person(workspaceId, "MANAGER", "Rahul");
    const data = forWorkspace(admin, db);
    const acme = await data.clients.create("Acme Retail");
    await data.clients.addManagers(acme.id, [arjun.membershipId]);
    const north = await data.clients.create("Northstar Clinics");
    await data.clients.addManagers(north.id, [rahul.membershipId]);
    const launch = await data.projects.create(acme.id, "Store launch");
    const camp = await data.projects.create(north.id, "Health camp");
    return { admin, arjun, rahul, data, acme, north, launch, camp };
  };
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

let a: Awaited<ReturnType<typeof world>>["a"];
let b: typeof a;
beforeAll(async () => {
  await createMigratedDatabase(url, configured);
  ({ a, b } = await world());
});

const ids = (rows: { id: string }[] | null) => rows?.map((row) => row.id);
const everything = async () => ({
  clients: await db.clientCompany.findMany({ orderBy: { id: "asc" } }),
  managers: await db.clientManager.findMany({ orderBy: { id: "asc" } }),
  projects: await db.project.findMany({ orderBy: { id: "asc" } }),
});

describe("tenant isolation of the data layer", () => {
  it("reads only its own clients", async () => {
    const { clients } = a.data;
    expect(ids(await clients.list())).toEqual([a.acme.id, a.north.id]);
    expect(ids(await clients.listManagedBy(a.arjun.membershipId))).toEqual([
      a.acme.id,
    ]);
    expect(await clients.listManagedBy(b.arjun.membershipId)).toEqual([]);
    // Both workspaces use the same name.
    expect((await clients.findByName("ACME RETAIL"))?.id).toBe(a.acme.id);
    await expect(clients.get(a.acme.id)).resolves.toMatchObject({
      id: a.acme.id,
    });
    await expect(clients.get(b.acme.id)).rejects.toThrow(NotFoundError);
  });

  it("changes nothing of another workspace's client", async () => {
    const before = await everything();
    const { clients } = a.data;

    for (const call of [
      () => clients.rename(b.acme.id, "Taken over"),
      () => clients.addManagers(b.acme.id, [a.arjun.membershipId]),
      () => clients.addManagers(b.acme.id, []),
      () => clients.addManagers(a.acme.id, [b.arjun.membershipId]),
      () => clients.removeManagers(b.acme.id, [b.arjun.membershipId]),
    ]) {
      await expect(call()).rejects.toThrow(NotFoundError);
    }
    // A foreign membership matches nothing to remove.
    await clients.removeManagers(a.acme.id, [b.arjun.membershipId]);

    expect(await everything()).toEqual(before);
  });

  it("reads and writes only its own projects", async () => {
    const before = await everything();
    const { projects } = a.data;

    expect(ids(await projects.list())).toEqual([a.camp.id, a.launch.id]);
    expect(ids(await projects.listManagedBy(a.arjun.membershipId))).toEqual([
      a.launch.id,
    ]);
    expect(await projects.listManagedBy(b.arjun.membershipId)).toEqual([]);
    expect(ids(await projects.listForClient(a.acme.id))).toEqual([a.launch.id]);
    expect(await projects.listForClient(b.acme.id)).toEqual([]);
    expect(await projects.findByName(b.acme.id, "Store launch")).toBeNull();
    expect(
      (await projects.findByName(a.acme.id, "store LAUNCH"))?.id,
    ).toBe(a.launch.id);
    await expect(projects.get(a.launch.id)).resolves.toMatchObject({
      id: a.launch.id,
      client: { id: a.acme.id },
    });
    await expect(projects.get(b.launch.id)).rejects.toThrow(NotFoundError);
    await expect(projects.create(b.acme.id, "Intrusion")).rejects.toThrow(
      NotFoundError,
    );

    expect(await everything()).toEqual(before);
  });

  it.each([undefined, null, "", { not: "" }, "x\u0000"])(
    "rejects the unusable id %j without touching any row",
    async (value) => {
      const before = await everything();
      const bad = value as string;
      const { clients, projects } = a.data;

      for (const call of [
        () => clients.get(bad),
        () => clients.listManagedBy(bad),
        () => clients.rename(bad, "x"),
        () => clients.addManagers(bad, []),
        () => clients.addManagers(a.acme.id, [bad]),
        () => clients.removeManagers(bad, []),
        () => clients.removeManagers(a.acme.id, [bad]),
        () => projects.get(bad),
        () => projects.listManagedBy(bad),
        () => projects.listForClient(bad),
        () => projects.findByName(bad, "x"),
        () => projects.create(bad, "x"),
      ]) {
        await expect(call()).rejects.toThrow(NotFoundError);
      }
      expect(await everything()).toEqual(before);
    },
  );

  it("is guarded on every new model", async () => {
    for (const call of [
      () => guarded.clientCompany.findMany(),
      () => guarded.clientManager.findMany(),
      () => guarded.project.findMany(),
      () => guarded.clientManager.deleteMany({ where: {} }),
      () =>
        guarded.project.update({
          where: { id: a.launch.id, workspaceId: a.admin.workspaceId },
          data: { workspaceId: b.admin.workspaceId },
        }),
    ]) {
      await expect(call()).rejects.toThrow(TenantGuardError);
    }
  });

  it("cannot link rows across workspaces, even without the data layer", async () => {
    await expect(
      db.project.create({
        data: {
          workspaceId: a.admin.workspaceId,
          clientId: b.acme.id,
          name: "x",
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.clientManager.create({
        data: {
          workspaceId: a.admin.workspaceId,
          clientId: a.acme.id,
          membershipId: b.arjun.membershipId,
        },
      }),
    ).rejects.toThrow();
  });
});

describe("names in the database", () => {
  it("are unique in a workspace ignoring case", async () => {
    const { clients } = a.data;
    await expect(clients.create("acme retail")).rejects.toThrow(NameTakenError);
    await expect(clients.rename(a.north.id, "ACME Retail")).rejects.toThrow(
      NameTakenError,
    );
    // Changing only the case of its own name is fine.
    await clients.rename(a.acme.id, "ACME Retail");
    await clients.rename(a.acme.id, "Acme Retail");
  });

  it("are unique for a client ignoring case", async () => {
    const { projects } = a.data;
    await expect(projects.create(a.acme.id, "STORE LAUNCH")).rejects.toThrow(
      NameTakenError,
    );
    const other = await projects.create(a.north.id, "Store launch");
    await db.project.delete({ where: { id: other.id } });
  });

  it("treats wildcard characters literally", async () => {
    expect(await a.data.clients.findByName("Acme%")).toBeNull();
    expect(await a.data.clients.findByName("Acme_Retail")).toBeNull();
  });

  it.each(["", " padded ", "x".repeat(101)])(
    "refuses to store %j",
    async (name) => {
      await expect(
        db.clientCompany.create({
          data: { workspaceId: a.admin.workspaceId, name },
        }),
      ).rejects.toThrow();
      await expect(
        db.project.create({
          data: {
            workspaceId: a.admin.workspaceId,
            clientId: a.acme.id,
            name,
          },
        }),
      ).rejects.toThrow();
    },
  );
});

describe("scoping by role and assignment", () => {
  it("shows an Admin everything and a Manager only what is assigned", async () => {
    expect(ids(await listClients(a.admin, db))).toEqual([
      a.acme.id,
      a.north.id,
    ]);
    expect(ids(await listClients(a.arjun, db))).toEqual([a.acme.id]);
    expect(ids(await listProjects(a.admin, db))).toEqual([
      a.camp.id,
      a.launch.id,
    ]);
    expect(ids(await listProjects(a.arjun, db))).toEqual([a.launch.id]);
  });

  it("shows a Member nothing until they own tasks, and a Guest has none", async () => {
    const member = await person(a.admin.workspaceId, "MEMBER");
    const guest = await person(a.admin.workspaceId, "GUEST");
    const clientUser = await person(a.admin.workspaceId, "CLIENT");

    for (const actor of [member, clientUser]) {
      expect(await listClients(actor, db)).toEqual([]);
      expect(await listProjects(actor, db)).toEqual([]);
    }
    expect(await listClients(guest, db)).toBeNull();
    expect(await listProjects(guest, db)).toBeNull();
    for (const actor of [member, guest, clientUser]) {
      expect(await getClient(actor, a.acme.id, db)).toBeNull();
      expect(await getProject(actor, a.launch.id, db)).toBeNull();
      expect(await listClientProjects(actor, a.acme.id, db)).toBeNull();
    }
  });

  it("answers unassigned, foreign and unknown ids the same way", async () => {
    for (const id of [a.north.id, b.acme.id, "no-such-id", 7, undefined]) {
      expect(await getClient(a.arjun, id, db)).toBeNull();
      expect(await listClientProjects(a.arjun, id, db)).toBeNull();
      expect(await addProject(a.arjun, id, "Sneaky", db)).toEqual({
        status: "denied",
      });
    }
    for (const id of [a.camp.id, b.launch.id, "no-such-id", 7, undefined]) {
      expect(await getProject(a.arjun, id, db)).toBeNull();
    }
    expect(await getProject(a.arjun, a.launch.id, db)).toMatchObject({
      id: a.launch.id,
      canOpenClient: true,
    });
    expect(await getClient(a.admin, b.acme.id, db)).toBeNull();
    expect(await getProject(a.admin, b.launch.id, db)).toBeNull();
  });
});

describe("creating and editing clients", () => {
  const names = (client: { managers: { name: string }[] } | null) =>
    client?.managers.map((manager) => manager.name);

  it("saves the client with its Managers", async () => {
    const { admin, arjun, rahul } = a;
    const result = await createClient(
      admin,
      {
        name: "  Bluepeak Interiors ",
        managerIds: [rahul.membershipId, arjun.membershipId],
      },
      db,
    );
    expect(result).toMatchObject({
      status: "ok",
      client: { name: "Bluepeak Interiors" },
    });
    if (result.status !== "ok") return;
    expect(names(result.client)).toEqual(["Arjun", "Rahul"]);
    expect(ids(await listClients(arjun, db))).toContain(result.client.id);

    const edited = await updateClient(
      admin,
      result.client.id,
      { name: "Bluepeak", managerIds: [rahul.membershipId] },
      db,
    );
    expect(edited).toMatchObject({ status: "ok", client: { name: "Bluepeak" } });
    expect(await getClient(arjun, result.client.id, db)).toBeNull();
    expect(names(await getClient(rahul, result.client.id, db))).toEqual([
      "Rahul",
    ]);
  });

  it("names the client already using a name", async () => {
    expect(
      await createClient(
        a.admin,
        { name: "acme retail", managerIds: [] },
        db,
      ),
    ).toEqual({
      status: "invalid",
      field: "name",
      error: "You already have a client called Acme Retail.",
    });
  });

  it("is denied to every role but Admin, changing nothing", async () => {
    const others = [
      a.arjun,
      await person(a.admin.workspaceId, "MEMBER"),
      await person(a.admin.workspaceId, "GUEST"),
      await person(a.admin.workspaceId, "CLIENT"),
    ];
    const before = await everything();
    for (const actor of others) {
      const input = { name: "Mine", managerIds: [] };
      expect(await createClient(actor, input, db)).toEqual({
        status: "denied",
      });
      expect(await updateClient(actor, a.acme.id, input, db)).toEqual({
        status: "denied",
      });
      expect(await listManagerChoices(actor, db)).toBeNull();
    }
    expect(await everything()).toEqual(before);
  });

  it("accepts only active Managers of this workspace, or saves nothing", async () => {
    const member = await person(a.admin.workspaceId, "MEMBER");
    const gone = await person(a.admin.workspaceId, "MANAGER", "Gone");
    await db.membership.update({
      where: { id: gone.membershipId },
      data: { deactivatedAt: new Date() },
    });
    const choices = ids(await listManagerChoices(a.admin, db));
    expect(choices).toContain(a.arjun.membershipId);
    expect(choices).not.toContain(gone.membershipId);
    expect(choices).not.toContain(member.membershipId);
    expect(choices).not.toContain(b.arjun.membershipId);
    const before = await everything();

    for (const id of [
      member.membershipId,
      gone.membershipId,
      b.arjun.membershipId,
      "no-such-id",
    ]) {
      const input = {
        name: "New name",
        managerIds: [a.arjun.membershipId, id],
      };
      for (const result of [
        await createClient(a.admin, input, db),
        await updateClient(a.admin, a.acme.id, input, db),
      ]) {
        expect(result).toMatchObject({
          status: "invalid",
          field: "managers",
        });
      }
    }
    expect(await everything()).toEqual(before);
  });

  it("keeps the assignment of a deactivated Manager when edited", async () => {
    const away = await person(a.admin.workspaceId, "MANAGER", "Away");
    const client = await a.data.clients.create(`Client ${randomUUID()}`);
    await a.data.clients.addManagers(client.id, [away.membershipId]);
    await db.membership.update({
      where: { id: away.membershipId },
      data: { deactivatedAt: new Date() },
    });

    await updateClient(
      a.admin,
      client.id,
      { name: client.name, managerIds: [] },
      db,
    );

    expect(names(await getClient(a.admin, client.id, db))).toEqual([]);
    expect((await a.data.clients.get(client.id)).managers).toHaveLength(1);
  });

  describe("edited by two Admins at once (S105)", () => {
    async function shared() {
      const { workspaceId } = a.admin;
      const rahul = await person(workspaceId, "MANAGER", "Rahul Verma");
      const kavita = await person(workspaceId, "MANAGER", "Kavita Rao");
      const client = await a.data.clients.create(`Client ${randomUUID()}`);
      await a.data.clients.addManagers(client.id, [a.arjun.membershipId]);
      const opened = { name: client.name, managerIds: [a.arjun.membershipId] };
      return { client, opened, rahul: rahul.membershipId, kavita: kavita.membershipId, arjun: a.arjun.membershipId };
    }
    const stored = async (id: string) => {
      const { name, managers } = await a.data.clients.get(id);
      return { name, managers: managers.map((m) => m.membershipId).sort() };
    };
    const edit = (id: string, input: Parameters<typeof updateClient>[2]) =>
      updateClient(a.admin, id, input, db);

    it("refuses a save based on older Managers, says what changed, then stores what is shown", async () => {
      const { client, opened, rahul, kavita, arjun } = await shared();
      await edit(client.id, { name: client.name, managerIds: [rahul], opened });
      const { updatedAt } = await db.clientCompany.findUniqueOrThrow({ where: { id: client.id } });

      const mine = { name: client.name, managerIds: [arjun, kavita] };
      const refused = await edit(client.id, { ...mine, opened });
      expect(refused).toMatchObject({
        status: "changed",
        client: { name: client.name, managers: [{ id: rahul, name: "Rahul Verma" }] },
        changes: {
          name: null,
          added: [{ id: rahul, name: "Rahul Verma" }],
          removed: [{ id: arjun }],
        },
      });
      expect(await stored(client.id)).toEqual({ name: client.name, managers: [rahul] });
      expect(await db.clientCompany.findUniqueOrThrow({ where: { id: client.id } })).toMatchObject({ updatedAt });

      const again = { name: client.name, managerIds: [rahul] };
      expect(
        await edit(client.id, { name: client.name, managerIds: [rahul, kavita], opened: again }),
      ).toMatchObject({ status: "ok" });
      expect(await stored(client.id)).toEqual({
        name: client.name,
        managers: [rahul, kavita].sort(),
      });
    });

    it("refuses over a new name, even one that differs only in capitals", async () => {
      const { client, opened, arjun } = await shared();
      const renamed = client.name.toUpperCase();
      await edit(client.id, { name: renamed, managerIds: [arjun], opened });
      expect(
        await edit(client.id, { name: `${client.name} India`, managerIds: [arjun], opened }),
      ).toMatchObject({
        status: "changed",
        changes: { name: renamed, added: [], removed: [] },
      });
      expect((await stored(client.id)).name).toBe(renamed);
    });

    it("saves without a word when both chose the same, or nothing changed", async () => {
      const { client, opened, rahul } = await shared();
      const same = { name: client.name, managerIds: [rahul], opened };
      expect(await edit(client.id, same)).toMatchObject({ status: "ok" });
      expect(await edit(client.id, same)).toMatchObject({ status: "ok" });
      expect((await stored(client.id)).managers).toEqual([rahul]);
    });

    it("does not count someone who has stopped being an active Manager", async () => {
      const { client, opened, kavita, arjun } = await shared();
      const leaver = await person(a.admin.workspaceId, "MANAGER", "Leaver");
      await a.data.clients.addManagers(client.id, [leaver.membershipId]);
      const withLeaver = { ...opened, managerIds: [arjun, leaver.membershipId] };
      await db.membership.update({
        where: { id: leaver.membershipId },
        data: { deactivatedAt: new Date() },
      });
      expect(
        await edit(client.id, { name: client.name, managerIds: [arjun, kavita], opened: withLeaver }),
      ).toMatchObject({ status: "ok" });
    });

    it("of two saves at the same moment, stores one and refuses the other", async () => {
      for (let round = 0; round < 6; round++) {
        const { client, opened, rahul, kavita } = await shared();
        const results = await Promise.all(
          [rahul, kavita].map((id) =>
            edit(client.id, { name: client.name, managerIds: [id], opened }),
          ),
        );
        expect(results.map((r) => r.status).sort()).toEqual(["changed", "ok"]);
        const winner = results[0].status === "ok" ? rahul : kavita;
        expect((await stored(client.id)).managers).toEqual([winner]);
      }
    });

    it.each([null, {}, { name: 7, managerIds: [] }, { name: "X", managerIds: "all" }])(
      "throws on the malformed starting point %j",
      async (opened) => {
        await expect(
          edit(a.acme.id, { name: "Fine", managerIds: [], opened }),
        ).rejects.toThrow(TypeError);
      },
    );
  });

  it("cannot edit what is not here, nor turn an edit into a create", async () => {
    const before = await everything();
    for (const id of [b.acme.id, "no-such-id", null, undefined, {}]) {
      expect(
        await updateClient(
          a.admin,
          id,
          { name: "Hijacked", managerIds: [] },
          db,
        ),
      ).toEqual({ status: "gone" });
    }
    expect(await everything()).toEqual(before);
  });

  it.each([
    { name: 7, managerIds: [] },
    { name: "Fine", managerIds: "all" },
    { name: "Fine", managerIds: [{ not: "" }] },
  ])("throws on the malformed input %j", async (input) => {
    await expect(createClient(a.admin, input, db)).rejects.toThrow(TypeError);
  });
});

describe("adding projects", () => {
  it("is open to an Admin and the assigned Manager", async () => {
    for (const [actor, name] of [
      [a.admin, "By the Admin"],
      [a.arjun, "By the Manager"],
    ] as const) {
      expect(await addProject(actor, a.acme.id, name, db)).toEqual({
        status: "ok",
        name,
        clientName: "Acme Retail",
      });
    }
    const listed = await listClientProjects(a.arjun, a.acme.id, db);
    expect(listed?.map((project) => project.name)).toEqual([
      "By the Admin",
      "By the Manager",
      "Store launch",
    ]);
  });

  it("explains a missing or used name", async () => {
    expect(await addProject(a.admin, a.acme.id, " ", db)).toEqual({
      status: "invalid",
      error: "Enter the project's name.",
    });
    expect(await addProject(a.admin, a.acme.id, "store launch", db)).toEqual({
      status: "invalid",
      error: "Acme Retail already has a project called Store launch.",
    });
  });

  it("is denied to others, changing nothing", async () => {
    const others = [
      a.rahul,
      await person(a.admin.workspaceId, "MEMBER"),
      await person(a.admin.workspaceId, "GUEST"),
      await person(a.admin.workspaceId, "CLIENT"),
      b.admin,
    ];
    const before = await everything();
    for (const actor of others) {
      expect(await addProject(actor, a.acme.id, "Nope", db)).toEqual({
        status: "denied",
      });
    }
    expect(await everything()).toEqual(before);
  });
});

describe("races and changes of role", () => {
  const settled = (results: { status: string }[]) =>
    results.map((result) => result.status).sort();

  it("lets only one of several creates of one name win", async () => {
    const name = `Race ${randomUUID()}`;
    const results = await Promise.all(
      [name, name.toUpperCase(), name.toLowerCase(), ` ${name} `].map(
        (typed) =>
          createClient(
            a.admin,
            { name: typed, managerIds: [a.arjun.membershipId] },
            db,
          ),
      ),
    );
    expect(settled(results)).toEqual(["invalid", "invalid", "invalid", "ok"]);
    const rows = await db.clientCompany.findMany({
      where: { workspaceId: a.admin.workspaceId, name },
      include: { managers: true },
    });
    expect(rows.map((row) => row.managers.length)).toEqual([1]);
  });

  it("lets only one of several adds of one project win", async () => {
    const name = `Race ${randomUUID()}`;
    const results = await Promise.all(
      [name, name.toUpperCase(), name.toLowerCase()].map((typed) =>
        addProject(a.admin, a.acme.id, typed, db),
      ),
    );
    expect(settled(results)).toEqual(["invalid", "invalid", "ok"]);
  });

  it("ignores case outside ASCII, and how accents were typed", async () => {
    const input = (name: string) => ({ name, managerIds: [] });
    await createClient(a.admin, input("École Über"), db);
    for (const name of ["école über", "éCOLE ÜBER"]) {
      expect(await createClient(a.admin, input(name), db)).toMatchObject({
        status: "invalid",
        field: "name",
      });
    }
  });

  it("gives an assignment left from an earlier role no access", async () => {
    // The role comes from the session, so these actors hold the new one.
    for (const role of ["MEMBER", "GUEST", "CLIENT"] as const) {
      const former: WorkActor = { ...a.arjun, role };
      expect(await getClient(former, a.acme.id, db)).toBeNull();
      expect(await getProject(former, a.launch.id, db)).toBeNull();
      expect(await listClientProjects(former, a.acme.id, db)).toBeNull();
      expect(await addProject(former, a.acme.id, "Former", db)).toEqual({
        status: "denied",
      });
      expect((await listClients(former, db)) ?? []).toEqual([]);
      expect((await listProjects(former, db)) ?? []).toEqual([]);
    }
  });
});
