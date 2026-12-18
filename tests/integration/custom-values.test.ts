// E08 S69: custom field values against a real database. Who may fill a field,
// each type's validation, the history wording, the filters (AND with each
// other and with the other filters, undated tasks never match), the counts S68
// left at 0, Simple mode, and that a Client reaches none of it. Assertions are
// on each test's own workspace and rows.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { TaskInput } from "../../src/lib/task";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import {
  archiveCustomField,
  createCustomField,
  getCustomField,
  getCustomFields,
  updateCustomField,
} from "../../src/server/work/custom-fields";
import {
  getCustomPanel,
  setCustomValue,
  type PanelField,
} from "../../src/server/work/custom-values";
import { getHistory } from "../../src/server/work/history";
import { saveView } from "../../src/server/work/saved-views";
import { filteredTasks } from "../../src/server/work/task-query";
import { createTask } from "../../src/server/work/tasks";
import { addWatcher } from "../../src/server/work/watchers-tags";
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
  name: string,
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
  const arjun = await person(a.workspaceId, "MANAGER", "Arjun Mehta");
  const neha = await person(a.workspaceId, "MEMBER", "Neha Iyer");
  const dev = await person(a.workspaceId, "MEMBER", "Dev Patel");
  const farah = await person(a.workspaceId, "GUEST", "Farah Khan");
  const client = await person(a.workspaceId, "CLIENT", "Asha Rao");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create(`Acme ${hex()}`);
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  return { admin, other, arjun, neha, dev, farah, client, acme };
}
type World = Awaited<ReturnType<typeof world>>;

async function task(w: World, title = `Task ${hex()}`, changes: Partial<TaskInput> = {}) {
  const result = await createTask(
    w.admin,
    {
      title,
      description: "",
      clientId: w.acme.id,
      projectId: "",
      ownerId: w.neha.membershipId,
      statusId: "",
      priority: "MEDIUM",
      startDate: "",
      dueDate: "",
      ...changes,
    },
    db,
  );
  if (result.status !== "ok") throw new Error(JSON.stringify(result));
  return result.key;
}

async function field(
  admin: WorkActor,
  name: string,
  type: string,
  options?: string[],
) {
  const outcome = await createCustomField(
    admin,
    { name, type, options: options?.map((text) => ({ id: null, name: text })) },
    db,
  );
  if (outcome.status !== "ok") throw new Error(`not created: ${outcome.status}`);
  return outcome.id;
}

const panel = async (actor: WorkActor, key: string) => {
  const result = await getCustomPanel(actor, key, db);
  if (result?.status !== "ok") throw new Error(JSON.stringify(result));
  return result;
};

const valueOf = async (actor: WorkActor, key: string, fieldId: string) =>
  (await panel(actor, key)).fields.find((f) => f.id === fieldId)!.value;

const rows = async (actor: WorkActor, search: string) => {
  const found = await filteredTasks(actor, new URLSearchParams(search), new Date(), db);
  return found!.list.rows.map((row) => row.key);
};

describe("filling a field", () => {
  it("stores each type, shows it as people read it, and logs it", async () => {
    const w = await world();
    const key = await task(w);
    const text = await field(w.admin, `Brand ${hex()}`, "TEXT");
    const num = await field(w.admin, `Budget ${hex()}`, "NUMBER");
    const date = await field(w.admin, `Launch ${hex()}`, "DATE");
    const drop = await field(w.admin, `Format ${hex()}`, "DROPDOWN", ["Reel", "Static"]);
    const options = (await panel(w.admin, key)).fields.find((f) => f.id === drop)!.options;

    expect(await setCustomValue(w.admin, key, text, "  NOVA-24  ", db)).toMatchObject({
      status: "ok",
      changed: true,
      value: { stored: "NOVA-24", shown: "NOVA-24" },
    });
    expect(await setCustomValue(w.admin, key, num, "1.2.3", db)).toMatchObject({
      status: "invalid",
    });
    expect(await setCustomValue(w.admin, key, num, "150,000.50", db)).toMatchObject({
      status: "ok",
      value: { stored: "150000.5", shown: "150,000.50" },
    });
    expect(await setCustomValue(w.admin, key, date, "4 Jan 2027", db)).toMatchObject({
      status: "ok",
      value: { stored: "2027-01-04", shown: "Mon 4 Jan 2027" },
    });
    expect(await setCustomValue(w.admin, key, drop, options[1]!.id, db)).toMatchObject({
      status: "ok",
      value: { shown: "Static" },
    });

    const history = await getHistory(w.admin, key, undefined, db);
    const words = history!.entries.map((entry) =>
      entry.what.map((word) => (typeof word === "string" ? word : word.strong)).join(""),
    );
    expect(words.some((line) => /set .* to NOVA-24/.test(line))).toBe(true);
    expect(words.some((line) => line.includes("Mon 4 Jan 2027"))).toBe(true);
  });

  it("logs a change with old and new, a clear with the old value, and a repeat nothing", async () => {
    const w = await world();
    const key = await task(w);
    const id = await field(w.admin, `Brand ${hex()}`, "TEXT");
    const logged = () =>
      db.activityEntry.count({
        where: { workspaceId: w.admin.workspaceId, field: `custom:${id}` },
      });
    await setCustomValue(w.admin, key, id, "one", db);
    expect(await logged()).toBe(1);
    expect(await setCustomValue(w.admin, key, id, "one", db)).toMatchObject({
      status: "ok",
      changed: false,
    });
    expect(await logged()).toBe(1);
    await setCustomValue(w.admin, key, id, "two", db);
    await setCustomValue(w.admin, key, id, null, db);
    expect(await logged()).toBe(3);
    expect(await valueOf(w.admin, key, id)).toBeNull();
    expect(
      await db.customFieldValue.count({
        where: { workspaceId: w.admin.workspaceId, fieldId: id },
      }),
    ).toBe(0);
    // Clearing what is not set logs nothing.
    await setCustomValue(w.admin, key, id, null, db);
    expect(await logged()).toBe(3);
  });

  it.each([
    ["TEXT", "x".repeat(201)],
    ["TEXT", "   "],
    ["NUMBER", "abc"],
    ["NUMBER", "1.234"],
    ["NUMBER", "1".repeat(13)],
    ["DATE", "31 Feb 2027"],
    ["DATE", "4 Jan 1999"],
    ["DATE", "someday"],
  ])("refuses a %s value of %j and stores nothing", async (type, input) => {
    const w = await world();
    const key = await task(w);
    const id = await field(w.admin, `F ${hex()}`, type);
    expect(await setCustomValue(w.admin, key, id, input, db)).toMatchObject({
      status: "invalid",
    });
    expect(await valueOf(w.admin, key, id)).toBeNull();
    expect(
      await db.activityEntry.count({
        where: { workspaceId: w.admin.workspaceId, field: `custom:${id}` },
      }),
    ).toBe(0);
  });

  it("offers only active options, refuses an archived or foreign one, keeps a held archived one", async () => {
    const w = await world();
    const key = await task(w);
    const id = await field(w.admin, `Format ${hex()}`, "DROPDOWN", ["Reel", "Static"]);
    const [reel, still] = (await panel(w.admin, key)).fields.find((f) => f.id === id)!.options;
    await setCustomValue(w.admin, key, id, reel!.id, db);
    const edit = await getCustomField(w.admin, id, db);
    if (edit.status !== "ok") throw new Error(edit.status);
    // The option is in use: it is retired, not deleted.
    await updateCustomField(
      w.admin,
      id,
      {
        name: edit.field.name,
        options: edit.field.options.map((option) => ({
          id: option.id,
          name: option.name,
          retired: option.id === reel!.id,
        })),
      },
      db,
    );
    const shown = (await panel(w.admin, key)).fields.find((f) => f.id === id)!;
    expect(shown.options.map((option) => option.id)).toEqual([still!.id]);
    expect(shown.value).toMatchObject({ shown: "Reel", optionRetired: true });
    expect(await setCustomValue(w.admin, key, id, reel!.id, db)).toMatchObject({
      status: "invalid",
    });
    expect(await setCustomValue(w.admin, key, id, randomUUID(), db)).toMatchObject({
      status: "invalid",
    });
  });

  it("follows the task permissions: Admin, the client's Manager, the owner; not others, not a Client", async () => {
    const w = await world();
    const key = await task(w);
    const id = await field(w.admin, `Brand ${hex()}`, "TEXT");
    const attempt = (actor: WorkActor) =>
      setCustomValue(actor, key, id, `v-${hex()}`, db);
    expect((await attempt(w.admin)).status).toBe("ok");
    expect((await attempt(w.arjun)).status).toBe("ok");
    expect((await attempt(w.neha)).status).toBe("ok");
    expect((await attempt(w.dev)).status).toBe("denied");
    expect((await attempt(w.farah)).status).toBe("denied");
    expect((await attempt(w.client)).status).toBe("denied");
    expect((await attempt(w.other)).status).toBe("denied");
    // A person who may see but not edit gets the card, read only.
    const colleague = await getCustomPanel(w.dev, key, db);
    expect(colleague).toBeNull();
    const manager = await panel(w.arjun, key);
    expect(manager.edit).toBe(true);
  });

  it("gives a person who may view but not edit a read-only card naming who to ask", async () => {
    const w = await world();
    const key = await task(w);
    await field(w.admin, `Brand ${hex()}`, "TEXT");
    // A watcher sees the task but may not change it.
    await addWatcher(w.admin, key, w.dev.membershipId, db);
    const read = await panel(w.dev, key);
    expect(read.edit).toBe(false);
    expect(read.owner).toBe("Neha Iyer");
    expect(read.managers).toEqual(["Arjun Mehta"]);
  });

  it("is not drawn or writable in Simple mode, and a Client sees nothing", async () => {
    const w = await world();
    const key = await task(w);
    const id = await field(w.admin, `Brand ${hex()}`, "TEXT");
    await setCustomValue(w.admin, key, id, "kept", db);
    expect(await getCustomPanel(w.client, key, db)).toBeNull();
    await setWorkspaceMode(w.admin, false, db);
    expect(await getCustomPanel(w.admin, key, db)).toBeNull();
    expect(await setCustomValue(w.admin, key, id, "new", db)).toEqual({
      status: "changed",
    });
    await setWorkspaceMode(w.admin, true, db);
    expect((await valueOf(w.admin, key, id))?.stored).toBe("kept");
  });

  it("keeps an archived field's value, read only", async () => {
    const w = await world();
    const key = await task(w);
    const id = await field(w.admin, `Old ${hex()}`, "TEXT");
    await setCustomValue(w.admin, key, id, "PO-1", db);
    expect((await archiveCustomField(w.admin, id, db)).status).toBe("ok");
    const read = await panel(w.admin, key);
    expect(read.fields.find((f) => f.id === id)).toBeUndefined();
    expect(read.archived.map((f: PanelField) => [f.id, f.value?.shown])).toEqual([
      [id, "PO-1"],
    ]);
    expect(await setCustomValue(w.admin, key, id, "PO-2", db)).toEqual({
      status: "changed",
    });
  });

  it("says when no field is defined, and who to ask", async () => {
    const w = await world();
    const key = await task(w);
    expect(await getCustomPanel(w.admin, key, db)).toEqual({
      status: "none",
      admin: true,
      adminName: null,
    });
    const asked = await getCustomPanel(w.arjun, key, db);
    expect(asked).toMatchObject({ status: "none", admin: false });
  });
});

describe("filtering by a field", () => {
  async function filled() {
    const w = await world();
    const text = await field(w.admin, `Brand ${hex()}`, "TEXT");
    const num = await field(w.admin, `Budget ${hex()}`, "NUMBER");
    const date = await field(w.admin, `Launch ${hex()}`, "DATE");
    const drop = await field(w.admin, `Format ${hex()}`, "DROPDOWN", ["Reel", "Static", "Story"]);
    const options = (await getCustomField(w.admin, drop, db)) as unknown as {
      field: { options: { id: string; name: string }[] };
    };
    const [reel, statik] = options.field.options;
    const k1 = await task(w, `A ${hex()}`);
    const k2 = await task(w, `B ${hex()}`);
    const k3 = await task(w, `C ${hex()}`);
    const k4 = await task(w, `D ${hex()}`);
    const set = (key: string, id: string, input: string) =>
      setCustomValue(w.admin, key, id, input, db);
    await set(k1, text, "Nova launch");
    await set(k1, num, "50000");
    await set(k1, date, "20 Dec 2026");
    await set(k1, drop, reel!.id);
    await set(k2, text, "NOVA refresh");
    await set(k2, num, "200000");
    await set(k2, date, "15 Jan 2027");
    await set(k2, drop, statik!.id);
    await set(k3, text, "100% organic_a");
    await set(k3, num, "75000.5");
    return { w, text, num, date, drop, reel: reel!.id, statik: statik!.id, k1, k2, k3, k4 };
  }
  const sorted = (keys: string[]) => [...keys].sort();

  it("matches text by contains ignoring case, and treats % and _ as plain characters", async () => {
    const { w, text, k1, k2, k3 } = await filled();
    expect(sorted(await rows(w.admin, `cf.${text}=nova`))).toEqual(sorted([k1, k2]));
    expect(await rows(w.admin, `cf.${text}=${encodeURIComponent("100%")}`)).toEqual([k3]);
    expect(await rows(w.admin, `cf.${text}=${encodeURIComponent("%")}`)).toEqual([k3]);
    expect(await rows(w.admin, `cf.${text}=${encodeURIComponent("_a")}`)).toEqual([k3]);
    expect(await rows(w.admin, `cf.${text}=${encodeURIComponent("n_va")}`)).toEqual([]);
  });

  it("matches numbers and dates inclusively, with open ends, never undated or unset tasks", async () => {
    const { w, num, date, k1, k2, k3 } = await filled();
    expect(sorted(await rows(w.admin, `cf.${num}=50000..200000`))).toEqual(
      sorted([k1, k2, k3]),
    );
    expect(await rows(w.admin, `cf.${num}=..60000`)).toEqual([k1]);
    expect(await rows(w.admin, `cf.${num}=100000..`)).toEqual([k2]);
    expect(await rows(w.admin, `cf.${date}=2026-12-20..2027-01-15`)).toHaveLength(2);
    expect(await rows(w.admin, `cf.${date}=2027-01-01..`)).toEqual([k2]);
    expect(await rows(w.admin, `cf.${date}=..2026-12-31`)).toEqual([k1]);
  });

  it("matches a dropdown by any chosen option and combines fields and other filters with AND", async () => {
    const { w, text, num, drop, reel, statik, k1, k2 } = await filled();
    expect(sorted(await rows(w.admin, `cf.${drop}=${reel},${statik}`))).toEqual(
      sorted([k1, k2]),
    );
    expect(await rows(w.admin, `cf.${drop}=${reel}`)).toEqual([k1]);
    expect(await rows(w.admin, `cf.${text}=nova&cf.${num}=..60000`)).toEqual([k1]);
    expect(
      await rows(w.admin, `cf.${text}=nova&client=${w.acme.id}&cf.${drop}=${statik}`),
    ).toEqual([k2]);
    expect(await rows(w.admin, `cf.${text}=nova&client=${randomUUID()}`)).toEqual([]);
  });

  it("drops a filter for an unknown field or a value that is not one, and says so", async () => {
    const { w, text, k1, k2, k3, k4 } = await filled();
    const found = await filteredTasks(
      w.admin,
      new URLSearchParams(`cf.${randomUUID()}=x&cf.${text}=nova`),
      new Date(),
      db,
    );
    expect(found!.ignored).toContain("custom field filters");
    expect(sorted(found!.list.rows.map((row) => row.key))).toEqual(sorted([k1, k2]));
    expect(found!.list.rows.map((row) => row.key)).not.toContain(k3);
    expect(found!.list.rows.map((row) => row.key)).not.toContain(k4);
  });

  it("ignores every field filter in Simple mode and says so, and keeps the fields on the way back", async () => {
    const { w, text, k1, k2, k3, k4 } = await filled();
    await setWorkspaceMode(w.admin, false, db);
    const found = await filteredTasks(
      w.admin,
      new URLSearchParams(`cf.${text}=nova`),
      new Date(),
      db,
    );
    expect(found!.options.custom).toBeUndefined();
    expect(found!.ignored).toContain("custom field filters");
    expect(sorted(found!.list.rows.map((row) => row.key))).toEqual(
      sorted([k1, k2, k3, k4]),
    );
    expect(await getWorkspaceMode(w.admin, db)).toMatchObject({
      advanced: false,
      kept: { fields: 4, values: 10, tasks: 3 },
    });
  });

  it("gives a Client no custom filter options", async () => {
    const { w } = await filled();
    const found = await filteredTasks(w.client, new URLSearchParams(""), new Date(), db);
    expect(found?.options.custom).toBeUndefined();
  });
});

describe("counts", () => {
  it("counts the tasks holding a value, the views using a field, and the option's tasks", async () => {
    const w = await world();
    const drop = await field(w.admin, `Format ${hex()}`, "DROPDOWN", ["Reel", "Static"]);
    const k1 = await task(w);
    const k2 = await task(w);
    const first = (await getCustomField(w.admin, drop, db)) as unknown as {
      field: { options: { id: string }[] };
    };
    const reel = first.field.options[0]!.id;
    await setCustomValue(w.admin, k1, drop, reel, db);
    await setCustomValue(w.admin, k2, drop, reel, db);
    expect(
      await saveView(w.admin, "TASKS", `View ${hex()}`, `cf.${drop}=${reel}`, db),
    ).toMatchObject({ status: "saved" });
    const page = await getCustomFields(w.admin, db);
    if (page.status !== "ok") throw new Error(page.status);
    const row = page.active.find((candidate) => candidate.id === drop)!;
    expect(row).toMatchObject({ tasks: 2, views: 1 });
    expect(row.options[0]).toMatchObject({ tasks: 2 });
    expect(row.options[1]).toMatchObject({ tasks: 0 });
    const archived = await archiveCustomField(w.admin, drop, db);
    expect(archived).toMatchObject({ status: "ok", tasks: 2 });
  });
});
