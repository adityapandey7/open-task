// E08 S66: the screens' server side against a real database. The Recurring and
// One-time filter (counts add up, scoped), the rule list, page and form per role,
// the Repeat panel, every write refused for a role without the right (called
// directly), the Admin's skipped-day notice in the inbox, and what a client user
// sees of rules (nothing). Assertions are about rows this test made, in its own
// workspaces, with random 16-hex data.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { ScheduledJob } from "../../src/server/jobs";
import type { WorkActor } from "../../src/server/work/actor";
import { getHistory } from "../../src/server/work/history";
import {
  getNotificationPage,
  getPanel,
  getUnreadCount,
  openNotification,
} from "../../src/server/work/notifications";
import {
  createRule,
  editRule,
  recurrenceGenerateHandler,
  stopRule,
} from "../../src/server/work/recurrence";
import {
  getRepeatPanel,
  getRuleForm,
  getRuleList,
  getRulePage,
} from "../../src/server/work/rule-pages";
import { filteredTasks } from "../../src/server/work/task-query";
import { createTask, getTask } from "../../src/server/work/tasks";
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

const hex = () => randomBytes(8).toString("hex");
const at = (day: string) => new Date(`${day}T03:00:00Z`);
const FRI = at("2026-12-18");

async function person(
  workspaceId: string,
  role: WorkActor["role"],
  name: string,
  clientId?: string,
) {
  const user = await db.user.create({ data: { email: `${hex()}@example.test`, name } });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, ...(clientId ? { clientId } : {}) },
  });
  return { workspaceId, membershipId: id, role, ...(clientId ? { clientId } : {}) } as WorkActor;
}

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  const { workspaceId } = seeded.a;
  const tag = hex();
  const admin: WorkActor = { ...seeded.a, role: "ADMIN" };
  const arjun = await person(workspaceId, "MANAGER", `Arjun ${tag}`);
  const rahul = await person(workspaceId, "MANAGER", `Rahul ${tag}`);
  const neha = await person(workspaceId, "MEMBER", `Neha ${tag}`);
  const dev = await person(workspaceId, "MEMBER", `Dev ${tag}`);
  const farah = await person(workspaceId, "GUEST", `Farah ${tag}`);
  const second = await person(workspaceId, "ADMIN", `Second admin ${tag}`);
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create(`Acme ${tag}`);
  const other = await data.clients.create(`Other ${tag}`);
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  await data.clients.addManagers(other.id, [rahul.membershipId]);
  const asha = await person(workspaceId, "CLIENT", `Asha ${tag}`, acme.id);
  return { admin, arjun, rahul, neha, dev, farah, second, acme, other, asha, tag };
}
type World = Awaited<ReturnType<typeof world>>;

const input = (w: World, over: Record<string, unknown> = {}) => ({
  title: `Rule ${hex()}`,
  clientId: w.acme.id,
  ownerId: w.neha.membershipId,
  freq: "WEEKLY",
  weekdays: [5],
  startDate: "2026-12-18",
  dueOffsetDays: 3,
  checklist: ["One", "Two"],
  ...over,
});

async function made(w: World, over: Record<string, unknown> = {}) {
  const result = await createRule(w.admin, input(w, over), FRI, db);
  if (result.status !== "ok") throw new Error(JSON.stringify(result));
  return result;
}

async function oneTime(w: World, title = `One-time ${hex()}`) {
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
    },
    db,
  );
  if (result.status !== "ok") throw new Error(JSON.stringify(result));
  return result.key;
}

describe("the Recurring and One-time filter", () => {
  it("splits the viewer's tasks in two that add up to the total", async () => {
    const w = await world();
    await made(w);
    const keys = [await oneTime(w), await oneTime(w)];
    const now = FRI;
    const all = await filteredTasks(w.admin, {}, now, db);
    const yes = await filteredTasks(w.admin, { recurring: "yes" }, now, db);
    const no = await filteredTasks(w.admin, { recurring: "no" }, now, db);
    expect(yes!.list.total).toBe(1);
    expect(no!.list.total).toBe(2);
    expect(yes!.list.total + no!.list.total).toBe(all!.list.total);
    expect(no!.list.rows.map((row) => row.key).sort()).toEqual([...keys].sort());
    expect(yes!.list.rows[0].repeat).toMatchObject({ words: "Repeats weekly", stopped: false });
    expect(no!.list.rows.every((row) => row.repeat === undefined)).toBe(true);
  });

  it("is only a narrowing: a Manager still sees only their clients' tasks", async () => {
    const w = await world();
    await made(w);
    await made(w, { clientId: w.other.id, ownerId: w.dev.membershipId });
    const arjun = await filteredTasks(w.arjun, { recurring: "yes" }, FRI, db);
    expect(arjun!.list.total).toBe(1);
    const admin = await filteredTasks(w.admin, { recurring: "yes" }, FRI, db);
    expect(admin!.list.total).toBe(2);
  });

  it("ignores a value it does not know and says so", async () => {
    const w = await world();
    const result = await filteredTasks(w.admin, { recurring: "maybe" }, FRI, db);
    expect(result!.query.recurring).toBeNull();
    expect(result!.ignored).toContain("repeats filter");
  });

  it("keeps a stopped rule's tasks Recurring and marks them stopped", async () => {
    const w = await world();
    const { id } = await made(w);
    expect((await stopRule(w.admin, id, FRI, db)).status).toBe("ok");
    const yes = await filteredTasks(w.admin, { recurring: "yes" }, FRI, db);
    expect(yes!.list.rows[0].repeat).toMatchObject({
      words: "Repeated weekly, stopped",
      stopped: true,
    });
  });
});

describe("the task page and its Repeat panel", () => {
  it("shows a rule-made task's marker, number and day, and links it for staff", async () => {
    const w = await world();
    const { id, created } = await made(w);
    const view = await getTask(w.admin, created, db);
    expect(view!.repeat).toMatchObject({
      ruleId: id,
      words: "Repeats weekly",
      number: expect.stringMatching(/^R-\d+$/),
      linked: true,
    });
    expect(view!.repeat!.on).toMatch(/Fri 18 Dec/);
    expect(await getRepeatPanel(w.admin, created, db)).toEqual({ state: "made" });
  });

  it("offers Set up repeat to an Admin and the client's Manager, and a locked button to others", async () => {
    const w = await world();
    const key = await oneTime(w);
    expect(await getRepeatPanel(w.admin, key, db)).toMatchObject({
      state: "none",
      canSet: true,
      href: `/recurring/new?task=${key}`,
    });
    expect(await getRepeatPanel(w.arjun, key, db)).toMatchObject({ canSet: true });
    const rahul = await getRepeatPanel(w.rahul, key, db);
    // Rahul manages another client: he cannot see this task at all.
    expect(rahul).toBeNull();
    const neha = await getRepeatPanel(w.neha, key, db);
    expect(neha).toMatchObject({ state: "none", canSet: false });
    expect((neha as { ask: string }).ask).toContain("(Admin)");
    expect((neha as { ask: string }).ask).toContain(`Arjun ${w.tag} (Manager)`);
  });

  it("prefills the form from a task, which itself stays one-time", async () => {
    const w = await world();
    const key = await oneTime(w, `Weekly report ${hex()}`);
    const form = await getRuleForm(w.admin, { task: key }, FRI, db);
    expect(form).toMatchObject({ status: "ok", mode: "create", from: { kind: "task", key } });
    if (!form || form.status !== "ok") throw new Error("expected a form");
    expect(form.initial.title).toMatch(/^Weekly report /);
    expect(form.initial.clientId).toBe(w.acme.id);
    expect(form.initial.ownerId).toBe(w.neha.membershipId);
    const view = await getTask(w.admin, key, db);
    expect(view!.repeat).toBeNull();
    expect((await filteredTasks(w.admin, { recurring: "no" }, FRI, db))!.list.rows.map((r) => r.key)).toContain(key);
  });
});

describe("the rule list, page and form per role", () => {
  it("lists rules by tab with counts, numbers and the created count", async () => {
    const w = await world();
    const first = await made(w);
    const second = await made(w, { clientId: w.other.id, ownerId: w.dev.membershipId });
    await stopRule(w.admin, second.id, FRI, db);
    const active = await getRuleList(w.admin, undefined, FRI, db);
    expect(active!.counts).toEqual({ active: 1, stopped: 1 });
    expect(active!.rows.map((row) => row.id)).toEqual([first.id]);
    expect(active!.rows[0]).toMatchObject({ created: 1, status: "active", number: expect.stringMatching(/^R-\d+$/) });
    const stopped = await getRuleList(w.admin, "stopped", FRI, db);
    expect(stopped!.rows.map((row) => row.id)).toEqual([second.id]);
    expect(stopped!.rows[0]).toMatchObject({ status: "stopped", next: "None" });
  });

  it("numbers rules in creation order within the workspace", async () => {
    const w = await world();
    const one = await made(w);
    const two = await made(w);
    const list = await getRuleList(w.admin, undefined, FRI, db);
    const number = (id: string) => Number(list!.rows.find((row) => row.id === id)!.number.slice(2));
    expect(number(two.id)).toBe(number(one.id) + 1);
  });

  it("shows a Manager their clients' rules, a Member read-only where they work, and no one else", async () => {
    const w = await world();
    const mine = await made(w);
    const theirs = await made(w, { clientId: w.other.id, ownerId: w.dev.membershipId });
    const arjun = await getRuleList(w.arjun, undefined, FRI, db);
    expect(arjun!.rows.map((row) => row.id)).toEqual([mine.id]);
    // Neha owns the task made for acme: she sees that rule, read only.
    const neha = await getRuleList(w.neha, undefined, FRI, db);
    expect(neha!.rows.map((row) => row.id)).toEqual([mine.id]);
    expect(neha!.canCreate).toBe(false);
    const page = await getRulePage(w.neha, mine.id, FRI, db);
    expect(page).toMatchObject({ canManage: false });
    expect(page!.ask).toContain("(Admin)");
    expect(await getRulePage(w.neha, theirs.id, FRI, db)).toBeNull();
    expect(await getRulePage(w.arjun, theirs.id, FRI, db)).toBeNull();
    expect(await getRulePage(w.farah, mine.id, FRI, db)).toBeNull();
  });

  it("gives a rule's page its summary, next five dates, history and Show these tasks link", async () => {
    const w = await world();
    const { id } = await made(w, { title: `Report ${hex()}` });
    const page = await getRulePage(w.admin, id, FRI, db);
    expect(page!.schedule).toBe("Every week on Friday");
    expect(page!.preview).toHaveLength(5);
    expect(page!.history).toHaveLength(1);
    expect(page!.history[0]).toMatchObject({ tone: "ok", label: "Created" });
    expect(page!.tasksHref).toBe(`/tasks?client=${w.acme.id}&recurring=yes`);
    expect(page!.canManage).toBe(true);
    expect(page!.taskCount).toBe(1);
    expect((await getRulePage(w.arjun, id, FRI, db))!.canManage).toBe(true);
  });

  it("locks the client and, once tasks exist, the start date of an edit, and refuses a stopped rule", async () => {
    const w = await world();
    const { id } = await made(w);
    const form = await getRuleForm(w.admin, { rule: id }, FRI, db);
    if (!form || form.status !== "ok") throw new Error("expected a form");
    expect(form).toMatchObject({ mode: "edit", clientLocked: true, startLocked: true });
    expect(form.made!.count).toBe(1);
    await stopRule(w.admin, id, FRI, db);
    expect(await getRuleForm(w.admin, { rule: id }, FRI, db)).toEqual({ status: "stopped", id });
    const similar = await getRuleForm(w.admin, { similar: id }, FRI, db);
    expect(similar).toMatchObject({ status: "ok", mode: "create", from: { kind: "similar" } });
  });

  it("denies the create and edit forms to a role without the right", async () => {
    const w = await world();
    const { id } = await made(w);
    for (const actor of [w.neha, w.farah]) {
      expect(await getRuleForm(actor, {}, FRI, db)).toMatchObject({ status: "denied" });
    }
    expect(await getRuleForm(w.rahul, { rule: id }, FRI, db)).toBeNull();
    expect(await getRuleForm(w.neha, { rule: id }, FRI, db)).toMatchObject({ status: "denied" });
  });

  it("marks an owner who is deactivated as Needs owner once a day is owed", async () => {
    const w = await world();
    const { id } = await made(w, { freq: "DAILY", weekdays: [], startDate: "2026-12-19" });
    await db.membership.update({ where: { id: w.neha.membershipId }, data: { deactivatedAt: new Date() } });
    await recurrenceGenerateHandler({ workspaceId: w.admin.workspaceId } as ScheduledJob, {
      now: at("2026-12-20"),
      db,
    });
    const list = await getRuleList(w.admin, undefined, at("2026-12-20"), db);
    expect(list!.rows.find((row) => row.id === id)).toMatchObject({ status: "needs-owner" });
    const page = await getRulePage(w.admin, id, at("2026-12-20"), db);
    expect(page!.ownerWarning).toMatchObject({ skippedDay: expect.stringMatching(/Sat 19 Dec/) });
  });
});

describe("writes without the right, called directly", () => {
  it("refuses create, edit and stop for a Member, a Guest and another client's Manager", async () => {
    const w = await world();
    const { id } = await made(w);
    for (const actor of [w.neha, w.dev, w.farah, w.rahul]) {
      expect(await createRule(actor, input(w), FRI, db)).toMatchObject({ status: "denied" });
      expect(await editRule(actor, id, { title: "hostile" }, FRI, db)).toMatchObject({ status: "denied" });
      expect(await stopRule(actor, id, FRI, db)).toMatchObject({ status: "denied" });
    }
    const page = await getRulePage(w.admin, id, FRI, db);
    expect(page).toMatchObject({ canManage: true });
    expect(page!.stopped).toBeNull();
  });
});

describe("the Admin's skipped-day notice", () => {
  it("is in the inbox, counts as unread, links to the rule page and is opened to it", async () => {
    const w = await world();
    const { id } = await made(w, { freq: "DAILY", weekdays: [], startDate: "2026-12-19" });
    await db.membership.update({ where: { id: w.neha.membershipId }, data: { deactivatedAt: new Date() } });
    await recurrenceGenerateHandler({ workspaceId: w.admin.workspaceId } as ScheduledJob, {
      now: at("2026-12-19"),
      db,
    });
    expect(await getUnreadCount(w.admin, db)).toBe(1);
    const panel = await getPanel(w.admin, at("2026-12-19"), db);
    expect(panel!.items).toHaveLength(1);
    const item = panel!.items[0];
    const detail = item.detail!;
    expect(detail.kind).toBe("skipped");
    expect(detail.href).toBe(`/recurring/${id}`);
    expect(detail.skipped!.heading).toMatch(/^Recurring task skipped: Rule /);
    expect(detail.skipped!.text).toContain("is deactivated");
    const page = await getNotificationPage(w.admin, "1", at("2026-12-19"), db);
    expect(page!.items.map((one) => one.id)).toEqual([item.id]);
    expect(await openNotification(w.admin, item.id, at("2026-12-19"), db)).toEqual({ status: "rule", id });
    expect(await getUnreadCount(w.admin, db)).toBe(0);
    // A Member never had it.
    expect((await getPanel(w.neha, at("2026-12-19"), db))!.items).toHaveLength(0);
    // The Manager of the client may open the rule, so they would see one too.
  });
});

describe("the activity source of a rule-made task", () => {
  it("says it was made by a rule, not an automatic reminder", async () => {
    const w = await world();
    const { created } = await made(w);
    const history = await getHistory(w.admin, created, undefined, db);
    expect(history!.entries.length).toBeGreaterThan(0);
    expect(history!.entries.every((entry) => entry.source === "repeating task")).toBe(true);
    expect(history!.entries.some((entry) => entry.source === "automatic reminder")).toBe(false);
  });
});

describe("a client user", () => {
  it("sees nothing of rules, panels or forms, and a rule-made task has no marker for them", async () => {
    const w = await world();
    const { id, created } = await made(w);
    expect(await getRuleList(w.asha, undefined, FRI, db)).toBeNull();
    expect(await getRulePage(w.asha, id, FRI, db)).toBeNull();
    expect(await getRuleForm(w.asha, { rule: id }, FRI, db)).toBeNull();
    expect(await getRepeatPanel(w.asha, created, db)).toBeNull();
    expect(await getUnreadCount(w.asha, db)).toBeNull();
  });
});
