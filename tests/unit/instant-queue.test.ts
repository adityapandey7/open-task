// E07 S60: which instant messages are queued for a stored notification, per the
// person's own channel choice and their consent. Pure logic over a stub of the
// data layer; the database behaviour (same transaction, rollback, once only) is
// in the integration tests.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelChoices } from "../../src/lib/notification-prefs";
import { deliverJobKey, NOTIFY_DELIVER_JOB } from "../../src/lib/notification";
import { queueInstant, type InstantData } from "../../src/server/notify/instant";
import type { Person } from "../../src/server/data";

const NOW = new Date("2026-12-12T05:00:00Z");

function stub(options: { whatsapp: boolean; email?: string }) {
  const calls = {
    emails: [] as { to: string; subject: string; body: string }[],
    chats: [] as { userId: string; template: string; params: Record<string, string> }[],
    jobs: [] as { kind: string; dedupeKey: string; runAt: Date; payload?: Record<string, string> }[],
  };
  const data = {
    notifications: {
      taskFacts: async () => ({
        number: 245,
        title: "Acme homepage review",
        dueDate: new Date("2026-12-18T00:00:00Z"),
        clientName: "Acme Retail",
      }),
    },
    members: {
      contacts: async (ids: string[]) =>
        ids.map((id) => ({
          id,
          userId: `user-${id}`,
          name: "Neha Iyer",
          email: options.email ?? "neha@example.test",
          deactivatedAt: null,
          whatsapp: options.whatsapp,
        })),
    },
    workspace: { get: async () => ({ id: "ws-1", name: "Brightlane Studio" }) },
    outbox: {
      email: async (message: { to: string; subject: string; body: string }) => {
        calls.emails.push(message);
        return `email-${calls.emails.length}`;
      },
      whatsapp: async (message: {
        userId: string;
        template: string;
        params: Record<string, string>;
      }) => {
        calls.chats.push(message);
        return `chat-${calls.chats.length}`;
      },
      job: async (job: {
        kind: string;
        dedupeKey: string;
        runAt: Date;
        payload?: Record<string, string>;
      }) => {
        calls.jobs.push(job);
      },
    },
  } as unknown as InstantData;
  return { data, calls };
}

const priya = {
  id: "priya",
  role: "MANAGER",
  deactivatedAt: null,
  name: "Priya Sharma",
  email: "priya@example.test",
} as Person;
const people = new Map([[priya.id, priya]]);
const choices = (over: Partial<ChannelChoices> = {}): ChannelChoices => ({
  IN_APP: true,
  EMAIL: true,
  WHATSAPP: false,
  ...over,
});

const run = (
  data: InstantData,
  channels: ChannelChoices,
  detail: Parameters<typeof queueInstant>[1]["detail"] = { kind: "assigned" },
) =>
  queueInstant(data, {
    detail,
    taskId: "task-1",
    actorId: "priya",
    stored: [{ id: "notification-1", recipientId: "neha" }],
    channels: new Map([["neha", channels]]),
    people,
    internal: false,
    now: NOW,
  });

beforeEach(() => {
  vi.stubEnv("AUTH_URL", "https://app.example.test");
});
afterEach(() => vi.unstubAllEnvs());

describe("queueInstant", () => {
  it("email on and WhatsApp off (the starting choice): one email, no WhatsApp", async () => {
    const { data, calls } = stub({ whatsapp: true });
    expect(await run(data, choices())).toEqual({ emails: 1, whatsapp: 0 });
    expect(calls.chats).toEqual([]);
    expect(calls.emails).toHaveLength(1);
    expect(calls.emails[0].to).toBe("neha@example.test");
    expect(calls.emails[0].subject).toBe(
      "[#T-245] Priya Sharma assigned you: Acme homepage review",
    );
    expect(calls.emails[0].body).toContain("https://app.example.test/tasks/T-245");
  });

  it("WhatsApp ticked and opted in: both, with one delivery job for the notification", async () => {
    const { data, calls } = stub({ whatsapp: true });
    expect(await run(data, choices({ WHATSAPP: true }))).toEqual({ emails: 1, whatsapp: 1 });
    expect(calls.chats[0]).toMatchObject({ userId: "user-neha", template: "task_assigned" });
    expect(calls.jobs).toEqual([
      {
        kind: NOTIFY_DELIVER_JOB,
        dedupeKey: deliverJobKey("ws-1", "notification-1"),
        runAt: NOW,
        payload: {
          recipientId: "neha",
          taskId: "task-1",
          emailId: "email-1",
          whatsappId: "chat-1",
        },
      },
    ]);
  });

  it("WhatsApp ticked but no consent: no WhatsApp message is queued", async () => {
    const { data, calls } = stub({ whatsapp: false });
    expect(await run(data, choices({ WHATSAPP: true }))).toEqual({ emails: 1, whatsapp: 0 });
    expect(calls.chats).toEqual([]);
    expect(calls.jobs[0].payload).not.toHaveProperty("whatsappId");
  });

  it("email turned off: only WhatsApp", async () => {
    const { data, calls } = stub({ whatsapp: true });
    expect(await run(data, choices({ EMAIL: false, WHATSAPP: true }))).toEqual({
      emails: 0,
      whatsapp: 1,
    });
    expect(calls.emails).toEqual([]);
    expect(calls.jobs[0].payload).not.toHaveProperty("emailId");
  });

  it("every channel off, or only the app: nothing is queued and no job is made", async () => {
    for (const off of [
      choices({ IN_APP: false, EMAIL: false }),
      choices({ EMAIL: false }),
    ]) {
      const { data, calls } = stub({ whatsapp: true });
      expect(await run(data, off)).toEqual({ emails: 0, whatsapp: 0 });
      expect(calls.emails).toEqual([]);
      expect(calls.chats).toEqual([]);
      expect(calls.jobs).toEqual([]);
    }
  });

  it("nothing stored (a repeat) queues nothing", async () => {
    const { data, calls } = stub({ whatsapp: true });
    const result = await queueInstant(data, {
      detail: { kind: "assigned" },
      taskId: "task-1",
      actorId: "priya",
      stored: [],
      channels: new Map(),
      people,
      internal: false,
      now: NOW,
    });
    expect(result).toEqual({ emails: 0, whatsapp: 0 });
    expect(calls.jobs).toEqual([]);
  });

  it("a mention in an Internal comment marks the job so delivery checks it again", async () => {
    const { data, calls } = stub({ whatsapp: false });
    await queueInstant(data, {
      detail: { kind: "mentioned", comment: "Have a look" },
      taskId: "task-1",
      actorId: "priya",
      stored: [{ id: "notification-1", recipientId: "neha" }],
      channels: new Map([["neha", choices()]]),
      people,
      internal: true,
      now: NOW,
    });
    expect(calls.jobs[0].payload).toMatchObject({ internal: "1" });
    expect(calls.emails[0].subject).toBe(
      "[#T-245] Priya Sharma mentioned you: Acme homepage review",
    );
  });

  it("an approval decision names who decided and the outcome", async () => {
    const { data, calls } = stub({ whatsapp: true });
    await run(data, choices({ WHATSAPP: true }), {
      kind: "decided",
      outcome: "changes",
      file: "flyer.pdf",
      version: 2,
      note: "Fix the price.",
    });
    expect(calls.emails[0].subject).toBe(
      "[#T-245] Priya Sharma (for Acme Retail) asked for changes: Acme homepage review",
    );
    expect(calls.emails[0].body).toContain('"Fix the price."');
    expect(calls.chats[0]).toMatchObject({ template: "approval_decided" });
    expect(JSON.stringify(calls.chats[0].params)).not.toContain("Fix the price");
  });
});
