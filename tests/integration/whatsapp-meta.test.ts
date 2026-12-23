// E11 S98: Meta's WhatsApp, from a signed webhook call through the route into the rules
// of S88 and S89, and what becomes of a message we sent. Real database, temporary file
// store, and Meta itself replaced by a stubbed fetch. Rows are of the test's own workspace.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { hashSender } from "../../src/lib/inbound";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { recordReport, retryWhatsApp, sendWhatsApp } from "../../src/server/whatsapp";
import { MetaWhatsAppProvider, messageRef } from "../../src/server/whatsapp/meta";
import { workspaceStatuses } from "../../src/server/work/statuses";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
const folder = mkdtempSync(join(tmpdir(), "s98-"));
// The route uses the app's own client, which reads this the first time it is needed.
process.env.DATABASE_URL = url;
process.env.FILE_STORAGE_DIR = folder;

const SECRET = randomBytes(16).toString("hex");
const OURS = "106540352242922";
const fetchMock = vi.fn<typeof fetch>();
const log = vi.fn();

beforeAll(() => createMigratedDatabase(url, configured));
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
  rmSync(folder, { recursive: true, force: true });
});
beforeEach(() => {
  vi.stubEnv("WHATSAPP_PROVIDER", "meta");
  vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "token");
  vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", OURS);
  vi.stubEnv("WHATSAPP_APP_SECRET", SECRET);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => Response.json({ messages: [{ id: wamid() }] }));
  vi.stubGlobal("fetch", fetchMock);
  log.mockReset();
  for (const method of ["error", "warn", "log", "info"] as const) {
    vi.spyOn(console, method).mockImplementation(log);
  }
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const hex = () => randomBytes(8).toString("hex");
const wamid = () => `wamid.${hex()}`;
const number = () => `9190${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

async function world() {
  const id = randomUUID();
  await db.workspace.create({ data: { id, name: `W ${hex()}` } });
  const digits = number();
  const user = await db.user.create({
    data: {
      email: `${hex()}@example.test`,
      name: `P ${hex()}`,
      phone: `+${digits}`,
      whatsappOptInAt: new Date("2026-12-14T10:00:00Z"),
      whatsappRepliesReviewedAt: new Date("2026-12-21T10:00:00Z"),
    },
  });
  const member = await db.membership.create({
    data: { workspaceId: id, userId: user.id, role: "ADMIN" },
  });
  const statuses = await workspaceStatuses(forWorkspace({ workspaceId: id }, db));
  const task = await db.task.create({
    data: {
      workspaceId: id,
      number: 318,
      title: `Task ${hex()}`,
      ownerId: member.id,
      assignedById: member.id,
      statusId: statuses.find((status) => status.name === "In progress")!.id,
      dueDate: new Date("2026-12-22T00:00:00Z"),
      visibility: "INTERNAL",
    },
  });
  return { id, digits, userId: user.id, task };
}
type World = Awaited<ReturnType<typeof world>>;

const envelope = (value: Record<string, unknown>) =>
  JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "102290129340398",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15550783881", phone_number_id: OURS },
              ...value,
            },
          },
        ],
      },
    ],
  });
const incoming = (from: string, over: Record<string, unknown>) => ({
  from,
  id: wamid(),
  timestamp: String(Math.floor(Date.now() / 1000)),
  type: "text",
  ...over,
});
const text = (from: string, body: string, over: Record<string, unknown> = {}) =>
  incoming(from, { text: { body }, ...over });

/** Calls the real route, signed unless `signature` says otherwise. */
async function call(body: string, signature?: string | null) {
  const { POST } = await import("../../src/app/api/inbound/whatsapp/route");
  const good = `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
  const header = signature === undefined ? good : signature;
  return POST(
    new Request("http://app.example.test/api/inbound/whatsapp", {
      method: "POST",
      headers: header === null ? {} : { "x-hub-signature-256": header },
      body,
    }),
  );
}

/** A due-date reminder sent through Meta, and the id Meta gave it. */
async function reminder(w: World) {
  const id = wamid();
  fetchMock.mockResolvedValueOnce(Response.json({ messages: [{ id }] }));
  const row = await sendWhatsApp(
    {
      recipient: { userId: w.userId },
      template: "task_due_reminder",
      params: { name: "P", key: "T-318", title: "x", client: "y", due: "today", link: "https://x.test" },
      workspaceId: w.id,
      taskId: w.task.id,
    },
    { db },
  );
  if (row === "skipped-no-consent") throw new Error("expected a row");
  return { id, row };
}

const inboundOf = (w: World) => db.inboundMessage.findMany({ where: { workspaceId: w.id } });
const taskOf = (w: World) => db.task.findUniqueOrThrow({ where: { id: w.task.id } });
const outbox = (id: string) => db.outboundWhatsApp.findUniqueOrThrow({ where: { id } });

describe("a signed message goes through the rules of S88 and S89", () => {
  it("a reply to a reminder that Meta delivered reports its task done, once", async () => {
    const w = await world();
    const { id, row } = await reminder(w);
    expect(row).toMatchObject({ status: "SENT", providerMessageId: messageRef(id) });
    fetchMock.mockClear();

    const body = envelope({
      contacts: [{ profile: { name: "P" }, wa_id: w.digits }],
      messages: [text(w.digits, "Done", { context: { from: "15550783881", id } })],
    });
    const response = await call(body);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
    expect((await taskOf(w)).reportedDoneAt).not.toBeNull();

    // Meta may bring the same message again.
    expect((await call(body)).status).toBe(200);
    expect(await inboundOf(w)).toHaveLength(1);
    // Nothing is answered.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a photo is fetched from Meta and becomes an Internal version", async () => {
    const w = await world();
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(40)]);
    fetchMock
      .mockResolvedValueOnce(
        Response.json({ url: "https://lookaside.fbsbx.com/x?mid=5", file_size: 44, id: "5" }),
      )
      .mockResolvedValueOnce(new Response(jpeg));
    const image = { id: "5", mime_type: "image/jpeg", caption: "T-318" };
    await call(envelope({ messages: [incoming(w.digits, { type: "image", image })] }));

    const versions = await db.deliverable.findMany({ where: { taskId: w.task.id } });
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ version: 1, sharedAt: null });
    expect(versions[0]!.fileName).toMatch(/^WhatsApp photo .*\.jpg$/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("a photo without a task is not fetched; the person is asked for the task ID as plain text", async () => {
    const w = await world();
    const image = { id: "5", mime_type: "image/jpeg" };
    await call(envelope({ messages: [incoming(w.digits, { type: "image", image })] }));
    expect(await inboundOf(w)).toMatchObject([{ reason: "wa_photo_no_task" }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [asked, init] = fetchMock.mock.calls[0]!;
    expect(asked).toBe(`https://graph.facebook.com/v27.0/${OURS}/messages`);
    expect(JSON.parse(init!.body as string)).toMatchObject({ to: `+${w.digits}`, type: "text" });
  });

  it("an unknown number changes nothing, gets no answer and has no photo fetched", async () => {
    const stranger = number();
    const image = { id: "5", mime_type: "image/jpeg", caption: "T-318 Done" };
    const response = await call(
      envelope({ messages: [incoming(stranger, { type: "image", image })] }),
    );
    expect(response.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("one call with several messages reads each of them, and leaves out an unknown kind", async () => {
    const [a, b] = [await world(), await world()];
    await call(
      envelope({
        messages: [
          text(a.digits, "T-318 Done"),
          incoming(a.digits, { type: "sticker", sticker: { id: "1" } }),
          text(b.digits, "T-318 Done"),
        ],
      }),
    );
    expect((await taskOf(a)).reportedDoneAt).not.toBeNull();
    expect((await taskOf(b)).reportedDoneAt).not.toBeNull();
  });

  it("an unsigned or wrongly signed call is a 401 and stores nothing", async () => {
    const w = await world();
    const body = envelope({ messages: [text(w.digits, "T-318 Done")] });
    const forged = `sha256=${createHmac("sha256", "guess").update(body).digest("hex")}`;
    for (const signature of [null, "", "sha256=00", forged]) {
      expect((await call(body, signature)).status).toBe(401);
    }
    vi.stubEnv("WHATSAPP_APP_SECRET", "");
    expect((await call(body)).status).toBe(401);
    expect(await inboundOf(w)).toEqual([]);
    expect(
      await db.inboundMessage.count({ where: { senderHash: hashSender(`+${w.digits}`) } }),
    ).toBe(0);
    expect((await taskOf(w)).reportedDoneAt).toBeNull();
  });

  it("logs no number and no words, also when something fails", async () => {
    const w = await world();
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    await call(envelope({ messages: [text(w.digits, "secret words")] }));
    expect(log).toHaveBeenCalled();
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).not.toContain(w.digits);
    expect(logged).not.toContain("secret words");
  });
});

describe("what becomes of a message we sent", () => {
  const status = (id: string, key: string, over: Record<string, unknown>) =>
    envelope({
      statuses: [
        { id, timestamp: "1", recipient_id: "919000000000", biz_opaque_callback_data: key, ...over },
      ],
    });
  const failure = {
    status: "failed",
    errors: [{ code: 131026, title: "Message undeliverable" }],
  };

  it("a message that did not arrive is FAILED with the reason, and a late 'sent' does not undo it", async () => {
    const w = await world();
    const [{ id, row }, other] = [await reminder(w), await reminder(w)];
    expect((await call(status(id, `${row.id}_1`, failure))).status).toBe(200);
    expect(await outbox(row.id)).toMatchObject({
      status: "FAILED",
      lastError: "Not delivered. 131026: Message undeliverable",
    });
    await call(status(id, `${row.id}_1`, { status: "sent" }));
    expect((await outbox(row.id)).status).toBe("FAILED");
    expect((await outbox(other.row.id)).status).toBe("SENT");
  });

  it("is found by its id when the key does not come back; an unknown one is a plain 200", async () => {
    const w = await world();
    const { id, row } = await reminder(w);
    expect((await call(status(wamid(), "", failure))).status).toBe(200);
    expect((await call(status(wamid(), "x_1", failure))).status).toBe(200);
    expect((await outbox(row.id)).status).toBe("SENT");
    await call(status(id, "", failure));
    expect((await outbox(row.id)).status).toBe("FAILED");
  });

  it("a late failure of the first try does not touch the second", async () => {
    const w = await world();
    const { id, row } = await reminder(w);
    await call(status(id, `${row.id}_1`, failure));
    expect(await retryWhatsApp(row.id, { db })).toMatchObject({ status: "SENT", attempts: 2 });
    await call(status(id, `${row.id}_1`, failure));
    expect((await outbox(row.id)).status).toBe("SENT");
  });

  it("when Meta did not answer, the message is not sent again, and the webhook settles it", async () => {
    const w = await world();
    const provider = new MetaWhatsAppProvider({ accessToken: "t", phoneNumberId: OURS, pauseMs: 0 });
    fetchMock.mockReset();
    fetchMock.mockRejectedValue(new DOMException("timeout", "TimeoutError"));
    const row = await sendWhatsApp(
      {
        recipient: { userId: w.userId },
        template: "task_due_reminder",
        params: {},
        workspaceId: w.id,
        taskId: w.task.id,
      },
      { db, provider },
    );
    if (row === "skipped-no-consent") throw new Error("expected a row");
    expect(row).toMatchObject({ status: "SENDING", lastError: "WhatsApp did not answer." });
    expect(await retryWhatsApp(row.id, { db, provider })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const id = wamid();
    await call(status(id, `${row.id}_1`, { status: "delivered" }));
    expect(await outbox(row.id)).toMatchObject({
      status: "SENT",
      lastError: null,
      providerMessageId: messageRef(id),
    });
    // So a reply to it still finds its task.
    await call(envelope({ messages: [text(w.digits, "Done", { context: { id } })] }));
    expect((await taskOf(w)).reportedDoneAt).not.toBeNull();
  });

  it("a report that is quicker than the end of the send is kept", async () => {
    const w = await world();
    const row = await sendWhatsApp(
      { recipient: { userId: w.userId }, template: "task_due_reminder", params: {}, workspaceId: w.id },
      {
        db,
        provider: {
          async send(_message, key) {
            await recordReport({ key: key!, messageId: "meta:x", failure: "Not delivered." }, { db });
            return { messageId: "meta:x" };
          },
        },
      },
    );
    expect(row).toMatchObject({ status: "FAILED", lastError: "Not delivered." });
  });
});

it("with the fake provider the route is as before: Meta's signature opens nothing", async () => {
  vi.stubEnv("WHATSAPP_PROVIDER", "fake");
  vi.stubEnv("INBOUND_SECRET", "s".repeat(32));
  expect((await call(envelope({ messages: [] }))).status).toBe(401);
});
