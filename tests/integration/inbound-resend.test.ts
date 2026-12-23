// E11 S97: Resend's webhook goes through the route into the rules of S81, against
// a real database. Resend itself is played by the test: nothing here opens a
// connection to it. Each test makes its own workspace and asserts only on it.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { POST } from "../../src/app/api/inbound/email/route";
import { newCaptureToken } from "../../src/lib/capture";
import { hashSender } from "../../src/lib/inbound";
import { createDbClient } from "../../src/server/db";
import { replyAddressFor } from "../../src/server/inbound/reply-address";
import {
  file,
  newSecret,
  receivedEvent,
  resendWith,
  signature,
  type TestMail,
} from "../support/resend-inbound";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
const folder = mkdtempSync(join(tmpdir(), "s97-"));
const SECRET = newSecret();
const INBOUND_SECRET = `inb-${randomBytes(16).toString("hex")}`;

const fetchMock = vi.fn<typeof fetch>();
const log = vi.spyOn(console, "error");
beforeAll(async () => {
  // The route uses the app's own client, which is made on its first use.
  process.env.DATABASE_URL = url;
  await createMigratedDatabase(url, configured);
});
beforeEach(() => {
  for (const [name, value] of Object.entries({
    INBOUND_PROVIDER: "resend",
    INBOUND_SECRET,
    INBOUND_EMAIL_DOMAIN: "in.example.test",
    REPLY_TOKEN_SECRET: "s97-reply-secret-0123456789abcdef",
    RESEND_INBOUND_API_KEY: "re_test_not_a_key",
    RESEND_INBOUND_WEBHOOK_SECRET: SECRET,
    FILE_STORAGE: "local",
    FILE_STORAGE_DIR: folder,
  })) {
    vi.stubEnv(name, value);
  }
  fetchMock.mockReset();
  log.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
  rmSync(folder, { recursive: true, force: true });
});

const hex = () => randomBytes(8).toString("hex");
const pdf = () => new Uint8Array(Buffer.from(`%PDF-1.7\n${hex()} ${"x".repeat(40)}`));

/** A workspace with an Admin, a forwarding address and one allowed domain. */
async function world() {
  const id = randomUUID();
  await db.workspace.create({ data: { id, name: `W ${hex()}` } });
  const email = `admin${hex()}@agency.example`;
  const user = await db.user.create({ data: { email, name: `Admin ${hex()}` } });
  await db.membership.create({ data: { workspaceId: id, userId: user.id, role: "ADMIN" } });
  const token = newCaptureToken();
  await db.captureAddress.create({ data: { workspaceId: id, token } });
  const domain = `${hex()}.example`;
  await db.allowedSender.create({ data: { workspaceId: id, kind: "DOMAIN", value: domain } });
  const mail = (over: Partial<TestMail> = {}): TestMail => ({
    id: randomUUID(),
    to: `capture+${token}@in.example.test`,
    from: `dana@${domain}`,
    ...over,
  });
  return { id, email, mail };
}

const rowsOf = (workspaceId: string) =>
  db.inboundMessage.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" } });
const tasksOf = (workspaceId: string) => db.task.findMany({ where: { workspaceId } });

const post = (body: string, headers: Record<string, string>) =>
  POST(new Request("http://app.test/api/inbound/email", { method: "POST", headers, body }));

/** Resend's webhook for a mail that it has, signed. */
function deliver(mail: TestMail, secret = SECRET) {
  fetchMock.mockImplementation(resendWith(mail));
  const body = JSON.stringify(receivedEvent(mail));
  return post(body, signature(secret, body));
}

async function expectTaken(response: Response) {
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("");
}

describe("a real message", () => {
  it("from an allowed sender becomes a task with its text and its file", async () => {
    const w = await world();
    const mail = w.mail({ files: [file("brief.pdf", pdf()), file("run.exe", pdf())] });
    await expectTaken(await deliver(mail));

    const [row] = await rowsOf(w.id);
    expect(row).toMatchObject({
      outcome: "CREATED",
      externalId: `<${mail.id}@mail.example>`,
      subject: "Banner for the sale",
      body: "Please make it blue.",
      sender: `Dana Whitfield <${mail.from}>`,
      attachmentCount: 2,
      skippedFiles: ["type|run.exe"],
    });
    const [task] = await tasksOf(w.id);
    expect(task).toMatchObject({ id: row.taskId, title: "Banner for the sale" });
    const files = await db.deliverable.findMany({ where: { workspaceId: w.id } });
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ taskId: task.id, fileName: "brief.pdf" });
  });

  it("twice, also at the same moment, is processed once", async () => {
    const w = await world();
    const mail = w.mail();
    for (const response of await Promise.all([deliver(mail), deliver(mail), deliver(mail)])) {
      await expectTaken(response);
    }
    await expectTaken(await deliver(mail));
    expect(await rowsOf(w.id)).toHaveLength(1);
    expect(await tasksOf(w.id)).toHaveLength(1);
  });

  it("from a sender that is not allowed leaves metadata only, and its files are never fetched", async () => {
    const w = await world();
    const mail = w.mail({ from: `x${hex()}@stranger.example`, files: [file("a.pdf", pdf())] });
    await expectTaken(await deliver(mail));
    const rows = await rowsOf(w.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      outcome: "REJECTED_SENDER",
      reason: "not_allowed",
      senderHash: hashSender(mail.from),
      subject: null,
      body: null,
      sender: null,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await tasksOf(w.id)).toHaveLength(0);
  });

  it("to an unknown address stores nothing", async () => {
    const w = await world();
    await expectTaken(await deliver(w.mail({ to: `capture+${newCaptureToken()}@in.example.test` })));
    await expectTaken(await deliver(w.mail({ to: "hello@in.example.test" })));
    expect(await rowsOf(w.id)).toHaveLength(0);
  });

  it("that answers a notification is applied to its task", async () => {
    const w = await world();
    await deliver(w.mail());
    const [task] = await tasksOf(w.id);
    const to = replyAddressFor({ workspaceId: w.id, number: task.number })!;
    const reply = w.mail({ to, from: w.email, email: { text: "Looks good so far" } });
    await expectTaken(await deliver(reply));
    expect((await rowsOf(w.id))[1]).toMatchObject({ outcome: "UPDATED", taskId: task.id });
    expect(await tasksOf(w.id)).toHaveLength(1);
  });
});

describe("a spoofed sender", () => {
  it.each([
    ["fails the checks", { authentication: { spf: "fail", dkim: "fail", dmarc: "fail" } }],
    ["passes them only for another domain", { authentication: { spf: "pass", dkim: "gray", dmarc: "fail" } }],
    ["has no result", { authentication: null }],
    [
      "brings a result of its own",
      { authentication: null, headers: { "authentication-results": "mx.resend.com; spf=pass; dkim=pass; dmarc=pass" } },
    ],
  ])("that %s is not processed, though the list allows it", async (_name, email) => {
    const w = await world();
    const mail = w.mail({ email, files: [file("a.pdf", pdf())] });
    const before = readdirSync(folder).length;
    await expectTaken(await deliver(mail));
    const rows = await rowsOf(w.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      outcome: "REJECTED_SENDER",
      reason: "unverified",
      subject: null,
      body: null,
      sender: null,
      taskId: null,
    });
    expect(await tasksOf(w.id)).toHaveLength(0);
    // Neither fetched nor stored.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(readdirSync(folder)).toHaveLength(before);
  });
});

describe("the signature", () => {
  it("a call that is not Resend's is a 401, asks nothing and stores nothing", async () => {
    const w = await world();
    const mail = w.mail();
    fetchMock.mockImplementation(resendWith(mail));
    const body = JSON.stringify(receivedEvent(mail));
    const good = signature(SECRET, body);
    const refused = async (headers: Record<string, string>, text = body) => {
      const response = await post(text, headers);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "Unauthorized" });
    };
    await refused({});
    // The fake provider's secret is no use while Resend is on.
    await refused({ Authorization: `Bearer ${INBOUND_SECRET}` });
    await refused(signature(newSecret(), body));
    await refused(good, body.replace("sale", "sales"));
    await refused(signature(SECRET, body, new Date(Date.now() - 6 * 60_000)));
    // Each webhook has its own secret: the one for bounces does not open this,
    // not even while the one for this is missing.
    const other = newSecret();
    vi.stubEnv("RESEND_WEBHOOK_SECRET", other);
    await refused(signature(other, body));
    for (const unset of [undefined, "", "whsec_"]) {
      vi.stubEnv("RESEND_INBOUND_WEBHOOK_SECRET", unset);
      await refused(signature(other, body));
      await refused(good);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await rowsOf(w.id)).toHaveLength(0);
    expect(await tasksOf(w.id)).toHaveLength(0);
  });

  it("signed, a bad shape is a 400 and another event is a 200", async () => {
    for (const [body, status] of [
      ["", 400],
      ["{", 400],
      ["null", 400],
      ['{"type":"email.received","data":{}}', 400],
      ["x".repeat(1024 * 1024 + 1), 400],
      ['{"type":"email.delivered","data":{}}', 200],
    ] as const) {
      expect((await post(body, signature(SECRET, body))).status).toBe(status);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("when the content cannot be fetched", () => {
  it.each([
    ["the mail", "html_format="],
    ["the list of files", "/attachments?"],
    ["a file", "cdn.resend.app"],
  ])("%s: 503, nothing is stored, and the next delivery is processed whole", async (_name, failing) => {
    const w = await world();
    const mail = w.mail({ files: [file("brief.pdf", pdf())] });
    const body = JSON.stringify(receivedEvent(mail));
    fetchMock.mockImplementation(async (input) =>
      String(input).includes(failing) ? new Response("", { status: 500 }) : resendWith(mail)(input),
    );
    const response = await post(body, signature(SECRET, body));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Try again later" });
    expect(await rowsOf(w.id)).toHaveLength(0);
    expect(log.mock.calls.join()).toMatch(/event=inbound-email-failed code=(file_)?status_500/);
    expect(log.mock.calls.join()).not.toMatch(/@|Banner|dana/i);

    await expectTaken(await deliver(mail));
    expect(await rowsOf(w.id)).toMatchObject([{ outcome: "CREATED", attachmentCount: 1, skippedFiles: [] }]);
  });
});

it("the fake provider still answers to its secret only, and Resend's signature is no use to it", async () => {
  vi.stubEnv("INBOUND_PROVIDER", "fake");
  const w = await world();
  const { to, from } = w.mail();
  const body = JSON.stringify({ to, from, subject: "Fake", text: "Hello", messageId: hex() });
  const refused = await post(body, signature(SECRET, body));
  expect(refused.status).toBe(401);
  expect(refused.headers.get("WWW-Authenticate")).toBe("Bearer");
  await expectTaken(await post(body, { Authorization: `Bearer ${INBOUND_SECRET}` }));
  expect(await rowsOf(w.id)).toMatchObject([{ outcome: "CREATED", subject: "Fake" }]);
  expect(fetchMock).not.toHaveBeenCalled();
});
