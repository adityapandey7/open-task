// The 5,000-task seed of the performance budget (E06 S57). `planWorkspace` is
// pure and deterministic apart from ids and e-mail addresses (so a unit test
// can check the counts and the spread it claims); `writeSeed` puts a plan into
// a database with createMany; `removeSeed` takes it out again.
import { randomBytes, randomUUID } from "node:crypto";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { PERF_SEED } from "../../src/lib/perf-budget.ts";
import { PRIVACY_NOTICE_VERSION } from "../../src/lib/privacy-notice.ts";
import { localToday } from "../../src/lib/work-day.ts";

export interface WorkspaceSpec {
  name: string;
  tasks: number;
  clients: number;
  projects: number;
  members: number;
  managers: number;
  tags: number;
  approvals: number;
  seed: number;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The default statuses, with the weight of tasks that have each. */
export const STATUS_MIX = [
  { name: "Not started", category: "NOT_STARTED", role: null, weight: 18 },
  { name: "In progress", category: "ACTIVE", role: null, weight: 30 },
  { name: "Under review", category: "ACTIVE", role: "REVIEW", weight: 8 },
  { name: "Waiting for client", category: "WAITING", role: "CLIENT_REVIEW", weight: 6 },
  { name: "Changes requested", category: "WAITING", role: "CHANGES", weight: 2 },
  { name: "Parked", category: "PARKED", role: null, weight: 4 },
  { name: "Completed", category: "DONE", role: null, weight: 32 },
] as const;

export const PRIORITY_MIX = [
  { priority: "LOW", weight: 20 },
  { priority: "MEDIUM", weight: 50 },
  { priority: "HIGH", weight: 22 },
  { priority: "URGENT", weight: 8 },
] as const;

const TAG_NAMES = [
  "social", "print", "web", "video", "copy", "urgent-fix", "retainer",
  "launch", "seasonal", "festival", "report", "design",
];
const VERBS = ["Draft", "Design", "Review", "Update", "Plan", "Publish", "Edit", "Refresh"];
const NOUNS = [
  "banner set", "newsletter", "landing page", "price flyer", "social calendar",
  "menu poster", "brand guide", "campaign report", "product shots", "video cut",
];

type Status = (typeof STATUS_MIX)[number]["name"];

export interface PlannedTask {
  id: string;
  workspaceId: string;
  number: number;
  title: string;
  clientId: string | null;
  projectId: string | null;
  ownerId: string;
  assignedById: string;
  statusId: string;
  status: Status;
  statusChangedAt: Date;
  approvalState: "NONE" | "PENDING" | "APPROVED" | "CHANGES_REQUESTED";
  priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  visibility: "INTERNAL" | "SHARED";
  dueDate: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Plan {
  workspace: { id: string; name: string; lastTaskNumber: number };
  adminUserId: string;
  adminEmail: string;
  users: { id: string; email: string; name: string }[];
  memberships: {
    id: string;
    workspaceId: string;
    userId: string;
    role: "ADMIN" | "MANAGER" | "MEMBER";
  }[];
  clients: { id: string; workspaceId: string; name: string }[];
  clientManagers: { id: string; workspaceId: string; clientId: string; membershipId: string }[];
  projects: { id: string; workspaceId: string; clientId: string; name: string }[];
  statuses: {
    id: string;
    workspaceId: string;
    name: string;
    category: string;
    role: string | null;
    position: number;
  }[];
  tags: { id: string; workspaceId: string; name: string }[];
  tasks: PlannedTask[];
  taskTags: { id: string; workspaceId: string; taskId: string; tagId: string }[];
  deliverables: {
    id: string;
    workspaceId: string;
    taskId: string;
    url: string;
    addedById: string;
    sharedAt: Date;
    createdAt: Date;
  }[];
  approvals: {
    id: string;
    workspaceId: string;
    taskId: string;
    deliverableId: string;
    status: "PENDING" | "APPROVED" | "CHANGES_REQUESTED";
    requestedById: string;
    requestedAt: Date;
    decidedById: string | null;
    decidedAt: Date | null;
    decidedVia: "PORTAL" | null;
    /** Required for a request for changes. */
    note: string | null;
  }[];
}

/** A small deterministic generator, so a seed is the same run after run. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (low: number, high: number) => low + Math.floor(next() * (high - low + 1));
  const pick = <T>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const weighted = <T extends { weight: number }>(items: readonly T[]) => {
    let at = next() * items.reduce((sum, item) => sum + item.weight, 0);
    for (const item of items) if ((at -= item.weight) < 0) return item;
    return items[items.length - 1];
  };
  const shuffle = <T>(items: readonly T[]) => {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };
  return { next, int, pick, weighted, shuffle };
}

/** The rows of one workspace. Dates are relative to `now`. */
export function planWorkspace(spec: WorkspaceSpec, now: Date): Plan {
  const random = generator(spec.seed);
  const workspaceId = randomUUID();
  const run = randomBytes(4).toString("hex");
  const today = localToday(now);
  const day = (offset: number) => new Date(today.getTime() + offset * DAY);

  const users: Plan["users"] = [];
  const memberships: Plan["memberships"] = [];
  for (let i = 0; i < spec.members; i++) {
    const id = randomUUID();
    users.push({
      id,
      email: `perf-${run}-${i}@example.test`,
      name: i === 0 ? "Perf Admin" : `Perf Person ${i}`,
    });
    memberships.push({
      id: randomUUID(),
      workspaceId,
      userId: id,
      role: i === 0 ? "ADMIN" : i <= spec.managers ? "MANAGER" : "MEMBER",
    });
  }
  const admin = memberships[0];
  const managers = memberships.filter((m) => m.role === "MANAGER");
  const assigners = [admin, ...managers];

  const clients = Array.from({ length: spec.clients }, (_, i) => ({
    id: randomUUID(),
    workspaceId,
    name: `Client ${String(i + 1).padStart(3, "0")} ${run}`,
  }));
  // Every tenth client has no manager, so a Manager's scope is a real subset.
  const clientManagers = clients.flatMap((client, i) =>
    managers.length === 0 || i % 10 === 9
      ? []
      : [{
          id: randomUUID(),
          workspaceId,
          clientId: client.id,
          membershipId: managers[i % managers.length].id,
        }],
  );
  const projects = Array.from({ length: spec.projects }, (_, i) => {
    const client = clients[i % clients.length];
    return {
      id: randomUUID(),
      workspaceId,
      clientId: client.id,
      name: `Project ${i + 1}`,
    };
  });
  const projectsOf = new Map<string, string[]>();
  for (const project of projects) {
    projectsOf.set(project.clientId, [...(projectsOf.get(project.clientId) ?? []), project.id]);
  }

  const statuses = STATUS_MIX.map((status, index) => ({
    id: randomUUID(),
    workspaceId,
    name: status.name,
    category: status.category,
    role: status.role,
    position: index + 1,
  }));
  const statusId = new Map(statuses.map((status) => [status.name, status.id]));
  const tags = TAG_NAMES.slice(0, spec.tags).map((name) => ({
    id: randomUUID(),
    workspaceId,
    name,
  }));

  const tasks: PlannedTask[] = [];
  const taskTags: Plan["taskTags"] = [];
  for (let n = 1; n <= spec.tasks; n++) {
    const status = random.weighted(STATUS_MIX);
    const open = status.category !== "DONE" && status.category !== "PARKED";
    // One task in twenty has no client (internal work).
    const client = random.next() < 0.05 ? null : random.pick(clients);
    const projectIds = client ? (projectsOf.get(client.id) ?? []) : [];
    // Most are well kept; about one in six has not been touched for 8 to 60 days.
    const stale = random.next() < 0.16;
    const updatedAt = new Date(
      now.getTime() - (stale ? random.int(8 * 24, 60 * 24) : random.int(0, 6 * 24)) * HOUR,
    );
    // Half a review queue is old: waiting more than 72 hours.
    const changedAt =
      status.role === "REVIEW" && random.next() < 0.45
        ? new Date(now.getTime() - random.int(73, 400) * HOUR)
        : new Date(Math.min(updatedAt.getTime(), now.getTime() - random.int(1, 70) * HOUR));
    let dueDate: Date | null;
    if (random.next() < 0.12) dueDate = null;
    else if (!open) dueDate = day(-random.int(1, 60));
    else dueDate = random.next() < 0.22 ? day(-random.int(1, 30)) : day(random.int(0, 45));
    const id = randomUUID();
    tasks.push({
      id,
      workspaceId,
      number: n,
      title: `${random.pick(VERBS)} ${random.pick(NOUNS)} ${n}`,
      clientId: client?.id ?? null,
      projectId: projectIds.length > 0 && random.next() < 0.8 ? random.pick(projectIds) : null,
      ownerId: random.pick(memberships).id,
      assignedById: random.pick(assigners).id,
      statusId: statusId.get(status.name)!,
      status: status.name,
      statusChangedAt: changedAt,
      approvalState: "NONE",
      priority: random.weighted(PRIORITY_MIX.map((p) => ({ ...p }))).priority,
      // Only a task with a client can be shared with it.
      visibility: client && random.next() < 0.2 ? "SHARED" : "INTERNAL",
      dueDate,
      createdAt: new Date(updatedAt.getTime() - random.int(1, 60) * DAY),
      updatedAt,
    });
    if (tags.length > 0 && random.next() < 0.3) {
      const first = random.pick(tags);
      const chosen = new Set([first]);
      if (random.next() < 0.3) chosen.add(random.pick(tags));
      for (const tag of chosen) {
        taskTags.push({ id: randomUUID(), workspaceId, taskId: id, tagId: tag.id });
      }
    }
  }

  // Approval requests on tasks where a client would have been asked.
  const eligible = random.shuffle(
    tasks.filter((t) =>
      ["Under review", "Waiting for client", "Changes requested", "Completed"].includes(t.status),
    ),
  ).slice(0, spec.approvals);
  const deliverables: Plan["deliverables"] = [];
  const approvals: Plan["approvals"] = [];
  for (const task of eligible) {
    const state =
      task.status === "Completed"
        ? "APPROVED"
        : task.status === "Changes requested"
          ? "CHANGES_REQUESTED"
          : "PENDING";
    const requestedAt = new Date(now.getTime() - random.int(2, 20 * 24) * HOUR);
    const deliverableId = randomUUID();
    deliverables.push({
      id: deliverableId,
      workspaceId,
      taskId: task.id,
      url: `https://example.test/proof/${task.number}`,
      addedById: admin.id,
      sharedAt: requestedAt,
      createdAt: requestedAt,
    });
    const decided = state !== "PENDING";
    approvals.push({
      id: randomUUID(),
      workspaceId,
      taskId: task.id,
      deliverableId,
      status: state,
      requestedById: admin.id,
      requestedAt,
      decidedById: decided ? admin.id : null,
      decidedAt: decided ? new Date(requestedAt.getTime() + HOUR) : null,
      decidedVia: decided ? "PORTAL" : null,
      note: state === "CHANGES_REQUESTED" ? "Please adjust the headline." : null,
    });
    task.approvalState = state;
  }

  return {
    workspace: { id: workspaceId, name: spec.name, lastTaskNumber: spec.tasks },
    adminUserId: users[0].id,
    adminEmail: users[0].email,
    users,
    memberships,
    clients,
    clientManagers,
    projects,
    statuses,
    tags,
    tasks,
    taskTags,
    deliverables,
    approvals,
  };
}

/** The measured workspace and the noise workspace. */
export function planPerfSeed(now: Date = new Date()) {
  return {
    main: planWorkspace(PERF_SEED.main, now),
    noise: planWorkspace(PERF_SEED.noise, now),
  };
}

const CHUNK = 1000;

async function inChunks<T>(rows: readonly T[], write: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += CHUNK) await write(rows.slice(i, i + CHUNK));
}

/** Writes one workspace's plan with createMany, parents first. */
export async function writeWorkspace(db: PrismaClient, plan: Plan): Promise<void> {
  const { workspace } = plan;
  await db.workspace.create({ data: workspace });
  await db.user.createMany({ data: plan.users });
  // Everyone has accepted the privacy notice, so signing in lands on the page
  // being measured (E11 S92). The records stay when the seed is removed: the
  // table is append-only, and they name no one.
  await db.consentRecord.createMany({
    data: plan.users.map((user) => ({
      userId: user.id,
      kind: "PRIVACY_NOTICE" as const,
      action: "ACCEPTED" as const,
      version: PRIVACY_NOTICE_VERSION,
    })),
  });
  await db.membership.createMany({ data: plan.memberships });
  await db.clientCompany.createMany({ data: plan.clients });
  await db.clientManager.createMany({ data: plan.clientManagers });
  await db.project.createMany({ data: plan.projects });
  await db.taskStatus.createMany({
    data: plan.statuses.map((s) => ({
      ...s,
      category: s.category as "ACTIVE",
      role: s.role as "REVIEW" | null,
    })),
  });
  await db.tag.createMany({ data: plan.tags });
  await inChunks(plan.tasks, (chunk) =>
    db.task.createMany({ data: chunk.map(({ status: _status, ...task }) => task) }),
  );
  await inChunks(plan.taskTags, (chunk) => db.taskTag.createMany({ data: chunk }));
  await inChunks(plan.deliverables, (chunk) =>
    db.deliverable.createMany({ data: chunk.map((d) => ({ ...d, kind: "LINK" as const })) }),
  );
  await inChunks(plan.approvals, (chunk) => db.approval.createMany({ data: chunk }));
}

export async function writeSeed(db: PrismaClient, seed: ReturnType<typeof planPerfSeed>) {
  await writeWorkspace(db, seed.main);
  await writeWorkspace(db, seed.noise);
}

/** Removes everything a plan wrote, children first. Safe to call twice. */
export async function removeWorkspace(db: PrismaClient, plan: Plan): Promise<void> {
  const where = { workspaceId: plan.workspace.id };
  await db.session.deleteMany({ where: { userId: { in: plan.users.map((u) => u.id) } } });
  await db.approval.deleteMany({ where });
  await db.deliverable.deleteMany({ where });
  await db.taskTag.deleteMany({ where });
  await db.task.deleteMany({ where });
  await db.tag.deleteMany({ where });
  await db.taskStatus.deleteMany({ where });
  await db.project.deleteMany({ where });
  await db.clientManager.deleteMany({ where });
  await db.membership.deleteMany({ where });
  await db.clientCompany.deleteMany({ where });
  await db.user.deleteMany({ where: { id: { in: plan.users.map((u) => u.id) } } });
  await db.workspace.deleteMany({ where: { id: plan.workspace.id } });
}

export async function removeSeed(db: PrismaClient, seed: ReturnType<typeof planPerfSeed>) {
  await removeWorkspace(db, seed.main);
  await removeWorkspace(db, seed.noise);
}
