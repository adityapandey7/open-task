// E08 S68: custom field definitions against a real database. Only an Admin
// defines them, only in Advanced mode, every write re-checks both inside its
// transaction, names are unique ignoring case (archived names stay reserved),
// the caps are 20 active fields and 30 options, and nothing leaks across
// workspaces. Assertions are on each test's own workspace.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { MAX_FIELDS, MAX_OPTIONS } from "../../src/lib/custom-fields";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import {
  archiveCustomField,
  createCustomField,
  getCustomField,
  getCustomFields,
  moveCustomField,
  restoreCustomField,
  updateCustomField,
} from "../../src/server/work/custom-fields";
import {
  getWorkspaceMode,
  setWorkspaceMode,
} from "../../src/server/work/workspace-mode";
import { companyFor } from "../support/client-user";
import { seedTwoWorkspaces } from "../support/isolation";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
beforeAll(() => createMigratedDatabase(url, configured));
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
});

const hex = () => randomUUID().replaceAll("-", "").slice(0, 12);

async function person(
  workspaceId: string,
  role: WorkActor["role"],
): Promise<WorkActor> {
  const user = await db.user.create({
    data: { email: `${randomUUID()}@example.test`, name: `P ${role}` },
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

/** A workspace with an Admin, in Advanced mode unless asked otherwise. */
async function world(advanced = true) {
  const { a, b } = await seedTwoWorkspaces(db);
  const admin: WorkActor = {
    workspaceId: a.workspaceId,
    membershipId: a.membershipId,
    role: "ADMIN",
  };
  const other: WorkActor = {
    workspaceId: b.workspaceId,
    membershipId: b.membershipId,
    role: "ADMIN",
  };
  if (advanced) await setWorkspaceMode(admin, true, db);
  return { admin, other };
}

const make = async (
  admin: WorkActor,
  name: string,
  type = "TEXT",
  options?: string[],
) => {
  const outcome = await createCustomField(
    admin,
    {
      name,
      type,
      options: options?.map((text) => ({ id: null, name: text })),
    },
    db,
  );
  if (outcome.status !== "ok") throw new Error(`not created: ${outcome.status}`);
  return outcome.id;
};

const active = async (admin: WorkActor) => {
  const page = await getCustomFields(admin, db);
  if (page.status !== "ok") throw new Error(page.status);
  return page;
};

describe("custom field definitions", () => {
  it("defines a text, number, date and dropdown field, in order, with their options", async () => {
    const { admin } = await world();
    const names = [`Text ${hex()}`, `Num ${hex()}`, `Date ${hex()}`, `Drop ${hex()}`];
    await make(admin, names[0]!, "TEXT");
    await make(admin, names[1]!, "NUMBER");
    await make(admin, names[2]!, "DATE");
    await make(admin, names[3]!, "DROPDOWN", ["Launch", "Always-on", "Event"]);
    const page = await active(admin);
    expect(page.active.map((f) => [f.place, f.name, f.type])).toEqual([
      [1, names[0], "TEXT"],
      [2, names[1], "NUMBER"],
      [3, names[2], "DATE"],
      [4, names[3], "DROPDOWN"],
    ]);
    expect(page.active[3]!.options.map((o) => o.name)).toEqual([
      "Launch",
      "Always-on",
      "Event",
    ]);
    expect(page.archived).toEqual([]);
  });

  it("is unavailable in Simple mode: the page says so and a write is refused", async () => {
    const { admin } = await world(false);
    expect(await getCustomFields(admin, db)).toEqual({ status: "simple", kept: 0 });
    expect(
      await createCustomField(admin, { name: `X ${hex()}`, type: "TEXT" }, db),
    ).toEqual({ status: "simple" });
    expect(await db.customField.count({ where: { workspaceId: admin.workspaceId } })).toBe(0);
  });

  it("keeps the fields when Advanced mode is switched off and counts them as kept", async () => {
    const { admin } = await world();
    await make(admin, `Keep ${hex()}`);
    await setWorkspaceMode(admin, false, db);
    expect(await getCustomFields(admin, db)).toEqual({ status: "simple", kept: 1 });
    expect((await getWorkspaceMode(admin, db))?.kept.fields).toBe(1);
    await setWorkspaceMode(admin, true, db);
    expect((await active(admin)).active).toHaveLength(1);
  });

  it.each(["MANAGER", "MEMBER", "GUEST", "CLIENT"] as const)(
    "denies a %s every read and write and changes nothing",
    async (role) => {
      const { admin } = await world();
      const id = await make(admin, `Mine ${hex()}`);
      const user = await person(admin.workspaceId, role);
      const denied = { status: "denied" };
      expect(await getCustomFields(user, db)).toEqual(denied);
      expect(await getCustomField(user, id, db)).toEqual(denied);
      expect(
        await createCustomField(user, { name: `No ${hex()}`, type: "TEXT" }, db),
      ).toEqual(denied);
      expect(await updateCustomField(user, id, { name: `Renamed ${hex()}` }, db)).toEqual(denied);
      expect(await moveCustomField(user, id, "down", db)).toEqual(denied);
      expect(await archiveCustomField(user, id, db)).toEqual(denied);
      expect(await restoreCustomField(user, id, db)).toEqual(denied);
      const rows = await db.customField.findMany({
        where: { workspaceId: admin.workspaceId },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ id, archivedAt: null });
    },
  );

  it("refuses an Admin demoted or deactivated since the page loaded", async () => {
    const { admin } = await world();
    const demoted = await person(admin.workspaceId, "ADMIN");
    await db.membership.update({
      where: { id: demoted.membershipId },
      data: { role: "MEMBER" },
    });
    expect(
      await createCustomField(demoted, { name: `D ${hex()}`, type: "TEXT" }, db),
    ).toEqual({ status: "denied" });
    const gone = await person(admin.workspaceId, "ADMIN");
    await db.membership.update({
      where: { id: gone.membershipId },
      data: { deactivatedAt: new Date() },
    });
    expect(
      await createCustomField(gone, { name: `G ${hex()}`, type: "TEXT" }, db),
    ).toEqual({ status: "denied" });
    expect(await db.customField.count({ where: { workspaceId: admin.workspaceId } })).toBe(0);
  });

  it("refuses a write once Advanced mode was switched off, even from an open page", async () => {
    const { admin } = await world();
    const id = await make(admin, `Open ${hex()}`);
    await setWorkspaceMode(admin, false, db);
    expect(await updateCustomField(admin, id, { name: `New ${hex()}` }, db)).toEqual({
      status: "simple",
    });
    expect(await archiveCustomField(admin, id, db)).toEqual({ status: "simple" });
    expect(await moveCustomField(admin, id, "up", db)).toEqual({ status: "simple" });
  });
});

describe("validation", () => {
  it("rejects an empty, blank and too long name with a message", async () => {
    const { admin } = await world();
    for (const name of ["", "   ", "​"]) {
      const outcome = await createCustomField(admin, { name, type: "TEXT" }, db);
      expect(outcome).toMatchObject({
        status: "invalid",
        problems: { name: "Enter a name for the field." },
      });
    }
    const long = "x".repeat(61);
    expect(await createCustomField(admin, { name: long, type: "TEXT" }, db)).toMatchObject({
      status: "invalid",
      problems: { name: "Use 60 characters or fewer. This name has 61." },
    });
    expect(
      await createCustomField(admin, { name: "y".repeat(60), type: "TEXT" }, db),
    ).toMatchObject({ status: "ok" });
  });

  it("rejects a name that differs only by case, and an archived field's name", async () => {
    const { admin } = await world();
    const name = `Campaign ${hex()}`;
    const id = await make(admin, name);
    expect(
      await createCustomField(admin, { name: name.toUpperCase(), type: "TEXT" }, db),
    ).toMatchObject({
      status: "invalid",
      problems: { name: expect.stringContaining(`A field named "${name}" already exists`) },
    });
    await archiveCustomField(admin, id, db);
    expect(
      await createCustomField(admin, { name: name.toLowerCase(), type: "NUMBER" }, db),
    ).toMatchObject({
      status: "invalid",
      problems: {
        name: "An archived field already uses this name. Restore it instead, or choose a different name.",
      },
    });
  });

  it("checks dropdown options: none, empty, duplicate, too long, too many", async () => {
    const { admin } = await world();
    const name = () => `Drop ${hex()}`;
    expect(
      await createCustomField(admin, { name: name(), type: "DROPDOWN", options: [] }, db),
    ).toMatchObject({ status: "invalid", problems: { options: "Add at least one option." } });
    const outcome = await createCustomField(
      admin,
      {
        name: name(),
        type: "DROPDOWN",
        options: [
          { id: null, name: "Seasonal" },
          { id: null, name: "" },
          { id: null, name: "seasonal" },
          { id: null, name: "z".repeat(61) },
        ],
      },
      db,
    );
    expect(outcome).toMatchObject({
      status: "invalid",
      problems: {
        option: {
          1: "Enter a name or remove this option.",
          2: '"seasonal" is already option 1. Options must be different.',
          3: "Use 60 characters or fewer. This option has 61.",
        },
      },
    });
    const many = Array.from({ length: MAX_OPTIONS + 1 }, (_, n) => ({
      id: null,
      name: `Option ${n}`,
    }));
    expect(
      await createCustomField(admin, { name: name(), type: "DROPDOWN", options: many }, db),
    ).toMatchObject({ status: "invalid", problems: { options: expect.stringContaining("30 options") } });
    expect(
      await createCustomField(
        admin,
        { name: name(), type: "DROPDOWN", options: many.slice(0, MAX_OPTIONS) },
        db,
      ),
    ).toMatchObject({ status: "ok" });
  });

  it("throws on what the form cannot send, and stores nothing", async () => {
    const { admin } = await world();
    await expect(
      createCustomField(admin, { name: `T ${hex()}`, type: "FORMULA" }, db),
    ).rejects.toThrow();
    await expect(
      createCustomField(admin, { name: 7, type: "TEXT" }, db),
    ).rejects.toThrow();
    await expect(
      createCustomField(admin, { name: `T ${hex()}`, type: "TEXT", key: "no" }, db),
    ).rejects.toThrow();
    expect(await db.customField.count({ where: { workspaceId: admin.workspaceId } })).toBe(0);
  });
});

describe("the cap", () => {
  it("allows 20 active fields, frees room on archive, and blocks a restore at 20", async () => {
    const { admin } = await world();
    const ids: string[] = [];
    for (let n = 0; n < MAX_FIELDS; n++) ids.push(await make(admin, `F${n} ${hex()}`));
    expect(
      await createCustomField(admin, { name: `Over ${hex()}`, type: "TEXT" }, db),
    ).toEqual({ status: "limit" });
    await archiveCustomField(admin, ids[0], db);
    const again = await make(admin, `Again ${hex()}`);
    expect(again).toBeTruthy();
    expect(await restoreCustomField(admin, ids[0], db)).toEqual({ status: "limit" });
    expect((await active(admin)).active).toHaveLength(MAX_FIELDS);
  });
});

describe("one-time key", () => {
  it("reports the field already made instead of a name clash, and makes one", async () => {
    const { admin } = await world();
    const key = `key-${hex()}`;
    const input = { name: `Once ${hex()}`, type: "TEXT", key };
    const first = await createCustomField(admin, input, db);
    const second = await createCustomField(admin, input, db);
    expect(first).toMatchObject({ status: "ok", already: false });
    expect(second).toMatchObject({ status: "ok", already: true });
    expect((second as { id: string }).id).toBe((first as { id: string }).id);
    expect(await db.customField.count({ where: { workspaceId: admin.workspaceId } })).toBe(1);
  });
});

describe("order, edit, archive and restore", () => {
  it("moves a field one place and stops at the ends", async () => {
    const { admin } = await world();
    const [a, b, c] = [
      await make(admin, `A ${hex()}`),
      await make(admin, `B ${hex()}`),
      await make(admin, `C ${hex()}`),
    ];
    expect(await moveCustomField(admin, c, "up", db)).toEqual({ status: "ok", moved: true });
    expect((await active(admin)).active.map((f) => f.id)).toEqual([a, c, b]);
    expect(await moveCustomField(admin, a, "up", db)).toEqual({ status: "ok", moved: false });
    expect(await moveCustomField(admin, b, "down", db)).toEqual({ status: "ok", moved: false });
    expect((await active(admin)).active.map((f) => f.id)).toEqual([a, c, b]);
  });

  it("renames a field and keeps its type; an archived or foreign field is not editable", async () => {
    const { admin, other } = await world();
    const id = await make(admin, `Old ${hex()}`, "NUMBER");
    const name = `New ${hex()}`;
    expect(await updateCustomField(admin, id, { name }, db)).toMatchObject({
      status: "ok",
      name,
    });
    const page = await getCustomField(admin, id, db);
    expect(page).toMatchObject({ status: "ok", field: { name, type: "NUMBER" } });
    // Another workspace's Admin cannot reach it, even in Advanced mode.
    await setWorkspaceMode(other, true, db);
    expect(await updateCustomField(other, id, { name: `X ${hex()}` }, db)).toEqual({
      status: "changed",
    });
    expect(await archiveCustomField(other, id, db)).toEqual({ status: "changed" });
    expect(await getCustomField(other, id, db)).toEqual({ status: "missing" });
    await archiveCustomField(admin, id, db);
    expect(await updateCustomField(admin, id, { name: `Z ${hex()}` }, db)).toEqual({
      status: "changed",
    });
    expect(await moveCustomField(admin, id, "up", db)).toEqual({ status: "changed" });
  });

  it("keeps option ids when options are renamed and reordered, and adds and removes options", async () => {
    const { admin } = await world();
    const id = await make(admin, `Drop ${hex()}`, "DROPDOWN", ["One", "Two", "Three"]);
    const before = (await getCustomField(admin, id, db)) as {
      field: { options: { id: string; name: string }[] };
    };
    const [one, two, three] = before.field.options;
    const outcome = await updateCustomField(
      admin,
      id,
      {
        name: `Drop ${hex()}`,
        options: [
          { id: three!.id, name: "Three renamed" },
          { id: one!.id, name: "One" },
          { id: null, name: "Four" },
        ],
      },
      db,
    );
    expect(outcome).toMatchObject({ status: "ok" });
    const after = (await getCustomField(admin, id, db)) as typeof before;
    expect(after.field.options.map((o) => [o.id, o.name])).toEqual([
      [three!.id, "Three renamed"],
      [one!.id, "One"],
      [expect.any(String), "Four"],
    ]);
    // "Two" was not used by any task, so it is gone for good.
    expect(await db.customFieldOption.count({ where: { id: two!.id } })).toBe(0);
  });

  it("allows no minimum of options after creation, and holds the cap of 30", async () => {
    const { admin } = await world();
    const id = await make(admin, `Drop ${hex()}`, "DROPDOWN", ["Only"]);
    const field = ((await getCustomField(admin, id, db)) as {
      field: { options: { id: string }[] };
    }).field;
    expect(
      await updateCustomField(
        admin,
        id,
        { name: `Drop ${hex()}`, options: [{ id: field.options[0]!.id, name: "Only", retired: true }] },
        db,
      ),
    ).toMatchObject({ status: "ok" });
    const retired = ((await getCustomField(admin, id, db)) as {
      field: { options: { retired: boolean }[] };
    }).field.options;
    expect(retired[0]!.retired).toBe(true);
    const many = Array.from({ length: MAX_OPTIONS + 1 }, (_, n) => ({ id: null, name: `O${n}` }));
    expect(await updateCustomField(admin, id, { name: `Drop ${hex()}`, options: many }, db)).toMatchObject({
      status: "invalid",
    });
    // An option id that is not this field's means the page is out of date.
    expect(
      await updateCustomField(
        admin,
        id,
        { name: `Drop ${hex()}`, options: [{ id: randomUUID(), name: "Ghost" }] },
        db,
      ),
    ).toEqual({ status: "changed" });
  });

  it("archives without deleting, reserves the name, and restores at the end", async () => {
    const { admin } = await world();
    const first = await make(admin, `First ${hex()}`);
    const second = await make(admin, `Second ${hex()}`);
    const archived = await archiveCustomField(admin, first, db);
    expect(archived).toMatchObject({ status: "ok" });
    const page = await active(admin);
    expect(page.active.map((f) => [f.id, f.place])).toEqual([[second, 1]]);
    expect(page.archived.map((f) => f.id)).toEqual([first]);
    expect(page.archived[0]!.archivedByName).toEqual(expect.any(String));
    expect(await db.customField.count({ where: { id: first } })).toBe(1);
    expect(await restoreCustomField(admin, first, db)).toMatchObject({ status: "ok" });
    expect((await active(admin)).active.map((f) => f.id)).toEqual([second, first]);
    expect(await restoreCustomField(admin, first, db)).toEqual({ status: "changed" });
  });

  it("leaves another workspace's fields untouched", async () => {
    const { admin, other } = await world();
    await setWorkspaceMode(other, true, db);
    const mine = await make(admin, `Mine ${hex()}`);
    const theirs = await make(other, `Mine ${hex()}`);
    // The same name is fine in two workspaces.
    const shared = `Shared ${hex()}`;
    await make(admin, shared);
    await make(other, shared);
    expect((await active(admin)).active.map((f) => f.id)).toContain(mine);
    expect((await active(admin)).active.map((f) => f.id)).not.toContain(theirs);
    expect((await active(other)).active.map((f) => f.id)).not.toContain(mine);
  });
});
