// E10 S81: the inbound pipeline against a real database. Each test makes its own
// workspace(s) and asserts only on rows of those, never on whole tables.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { newCaptureToken } from "../../src/lib/capture";
import {
  dedupeKey,
  hashSender,
  INBOUND_PRUNE_JOB,
  type InboundMessage,
} from "../../src/lib/inbound";
import { createDbClient } from "../../src/server/db";
import { ingest } from "../../src/server/inbound/ingest";
import { inboundPruneHandler } from "../../src/server/inbound/prune";
import { getCaptureSettings } from "../../src/server/work/capture";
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
const NOW = new Date("2026-12-21T09:00:00Z");

async function workspace(opts: { active?: boolean; allow?: string[] } = {}) {
  const id = `ws-${hex()}`;
  await db.workspace.create({ data: { id, name: `W ${hex()}` } });
  const token = newCaptureToken();
  const address = await db.captureAddress.create({
    data: { workspaceId: id, token, active: opts.active ?? true },
  });
  for (const value of opts.allow ?? []) {
    await db.allowedSender.create({
      data: {
        workspaceId: id,
        kind: value.includes("@") ? "EMAIL" : "DOMAIN",
        value,
      },
    });
  }
  return { id, token, addressId: address.id };
}

const mail = (
  token: string,
  over: Partial<InboundMessage> = {},
): InboundMessage => ({
  channel: "EMAIL",
  externalId: `m-${hex()}`,
  to: `capture+${token}@in.example.test`,
  from: `p${hex()}@client.example`,
  subject: "Please add a task",
  text: `Secret body ${hex()}`,
  threadRef: null,
  attachments: [{ name: "a.pdf", size: 10 }],
  authenticated: true,
  messageIdHeader: null,
  autoSubmitted: false,
  bulk: false,
  emptyReturnPath: false,
  ownNotification: false,
  receivedAt: NOW,
  ...over,
});

const rowsOf = (workspaceId: string) =>
  db.inboundMessage.findMany({ where: { workspaceId } });

describe("S81 ingest", () => {
  it("a sender that is not allowed leaves metadata only, no subject and no body", async () => {
    const w = await workspace({ allow: ["someone@else.example"] });
    const m = mail(w.token);
    const result = await ingest(m, { db, now: NOW });
    expect(result).toMatchObject({ status: "recorded", outcome: "REJECTED_SENDER", reason: "not_allowed" });
    const rows = await rowsOf(w.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      subject: null,
      body: null,
      taskId: null,
      senderHash: hashSender(m.from),
      addressId: w.addressId,
    });
    expect(JSON.stringify(rows)).not.toContain(m.from);
    expect(JSON.stringify(rows)).not.toContain(m.text);
  });

  it("an unauthenticated sender is rejected even when allowed", async () => {
    const m = mail("x");
    const w = await workspace({ allow: ["client.example"] });
    const result = await ingest({ ...m, to: `capture+${w.token}@d.test`, authenticated: false }, { db, now: NOW });
    expect(result).toMatchObject({ outcome: "REJECTED_SENDER", reason: "unverified" });
  });

  it("an unknown or malformed address stores nothing, not even metadata", async () => {
    const w = await workspace({ allow: ["client.example"] });
    const before = await rowsOf(w.id);
    expect(await ingest(mail(newCaptureToken()), { db, now: NOW })).toEqual({ status: "ignored" });
    expect(await ingest(mail("short"), { db, now: NOW })).toEqual({ status: "ignored" });
    expect(await ingest({ ...mail(w.token), to: "someone@in.example.test" }, { db, now: NOW })).toEqual({ status: "ignored" });
    expect(await rowsOf(w.id)).toEqual(before);
  });

  it("a rotated token stops working", async () => {
    const w = await workspace({ allow: ["client.example"] });
    await db.captureAddress.update({ where: { id: w.addressId }, data: { token: newCaptureToken() } });
    expect(await ingest(mail(w.token), { db, now: NOW })).toEqual({ status: "ignored" });
    expect(await rowsOf(w.id)).toHaveLength(0);
  });

  it("an address that is off records metadata as REJECTED_ADDRESS", async () => {
    const w = await workspace({ active: false, allow: ["client.example"] });
    const result = await ingest(mail(w.token), { db, now: NOW });
    expect(result).toMatchObject({ outcome: "REJECTED_ADDRESS", reason: "address_off" });
    expect((await rowsOf(w.id))[0]).toMatchObject({ body: null, subject: null });
  });

  it("an allowed sender with no one to own the task is UNMATCHED with metadata only (S82)", async () => {
    // A workspace with no active Admin or Manager: nothing can own a new task.
    const w = await workspace({ allow: ["client.example"] });
    const m = mail(w.token);
    const result = await ingest(m, { db, now: NOW });
    expect(result).toMatchObject({ outcome: "UNMATCHED", reason: "no_owner" });
    const [row] = await rowsOf(w.id);
    expect(row).toMatchObject({ outcome: "UNMATCHED", reason: "no_owner", subject: null, body: null, taskId: null });
    expect(JSON.stringify(row)).not.toContain(m.text);
  });

  it("an exact address and a domain both allow; a subdomain does not", async () => {
    const w = await workspace({ allow: ["ann@exact.example", "dom.example"] });
    for (const [from, outcome] of [
      ["ann@exact.example", "UNMATCHED"],
      ["bob@exact.example", "REJECTED_SENDER"],
      [`x${hex()}@dom.example`, "UNMATCHED"],
      [`x${hex()}@sub.dom.example`, "REJECTED_SENDER"],
    ] as const) {
      const r = await ingest(mail(w.token, { from }), { db, now: NOW });
      expect(r).toMatchObject({ outcome });
    }
  });

  it("auto-submitted, bulk, empty-return-path and own mail is recorded as not read", async () => {
    const w = await workspace({ allow: ["client.example"] });
    for (const [over, reason] of [
      [{ autoSubmitted: true }, "auto_mail"],
      [{ bulk: true }, "auto_mail"],
      [{ emptyReturnPath: true }, "auto_mail"],
      [{ ownNotification: true }, "own_mail"],
      [{ subject: "", text: "" }, "empty"],
    ] as const) {
      const r = await ingest(mail(w.token, over), { db, now: NOW });
      expect(r).toMatchObject({ outcome: "UNMATCHED", reason });
    }
    expect(await rowsOf(w.id)).toHaveLength(5);
  });

  it("the same message twice is processed once", async () => {
    const w = await workspace({ allow: ["client.example"] });
    const m = mail(w.token);
    expect(await ingest(m, { db, now: NOW })).toMatchObject({ status: "recorded" });
    expect(await ingest({ ...m }, { db, now: NOW })).toEqual({ status: "duplicate" });
    expect(await rowsOf(w.id)).toHaveLength(1);
  });

  it("the same message delivered at the same moment is processed once", async () => {
    const w = await workspace({ allow: ["client.example"] });
    const m = mail(w.token);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => ingest({ ...m }, { db, now: NOW })),
    );
    expect(results.filter((r) => r.status === "recorded")).toHaveLength(1);
    expect(results.filter((r) => r.status === "duplicate")).toHaveLength(5);
    expect(await rowsOf(w.id)).toHaveLength(1);
  });

  it("a message without an id is deduped by sender, subject, date and body", async () => {
    const w = await workspace({ allow: ["client.example"] });
    const m = mail(w.token, { externalId: null });
    await ingest(m, { db, now: NOW });
    expect(await ingest({ ...m }, { db, now: NOW })).toEqual({ status: "duplicate" });
    expect(await ingest({ ...m, text: `${m.text} more` }, { db, now: NOW })).toMatchObject({ status: "recorded" });
    expect(await rowsOf(w.id)).toHaveLength(2);
  });

  it("limits one sender to 20 an hour, recording the reason, and recovers after the hour", async () => {
    const w = await workspace({ allow: ["client.example"] });
    const from = `p${hex()}@client.example`;
    for (let i = 0; i < 20; i++) {
      expect(await ingest(mail(w.token, { from }), { db, now: NOW })).toMatchObject({ outcome: "UNMATCHED" });
    }
    const limited = await ingest(mail(w.token, { from }), { db, now: NOW });
    expect(limited).toMatchObject({ outcome: "REJECTED_SENDER", reason: "rate_sender" });
    // Another sender is not affected.
    expect(await ingest(mail(w.token), { db, now: NOW })).toMatchObject({ outcome: "UNMATCHED" });
    const later = new Date(NOW.getTime() + 61 * 60 * 1000);
    expect(await ingest(mail(w.token, { from, receivedAt: later }), { db, now: later })).toMatchObject({ outcome: "UNMATCHED" });
  });

  it("limits a workspace to 60 an hour, and another workspace is not affected", async () => {
    const w = await workspace({ allow: ["client.example"] });
    const other = await workspace({ allow: ["client.example"] });
    for (let i = 0; i < 60; i++) {
      await ingest(mail(w.token), { db, now: NOW });
    }
    const limited = await ingest(mail(w.token), { db, now: NOW });
    expect(limited).toMatchObject({ outcome: "REJECTED_SENDER", reason: "rate_workspace" });
    expect(await ingest(mail(other.token), { db, now: NOW })).toMatchObject({ outcome: "UNMATCHED" });
  });

  it("two workspaces stay apart: rows, allow-lists and dedupe", async () => {
    const a = await workspace({ allow: ["client.example"] });
    const b = await workspace({ allow: ["nobody.example"] });
    const m = mail(a.token, { externalId: "same-id" });
    await ingest(m, { db, now: NOW });
    // The same provider id sent to the other workspace is its own message.
    const toB = await ingest({ ...m, to: `capture+${b.token}@in.example.test` }, { db, now: NOW });
    expect(toB).toMatchObject({ status: "recorded", outcome: "REJECTED_SENDER" });
    expect(dedupeKey(a.id, m)).not.toBe(dedupeKey(b.id, m));
    expect(await rowsOf(a.id)).toHaveLength(1);
    expect(await rowsOf(b.id)).toHaveLength(1);
    expect((await rowsOf(a.id))[0].addressId).toBe(a.addressId);
  });

  it("a client user can read nothing of it", async () => {
    const w = await workspace({ allow: ["client.example"] });
    await ingest(mail(w.token), { db, now: NOW });
    const company = await db.clientCompany.create({ data: { workspaceId: w.id, name: `C ${hex()}` } });
    const user = await db.user.create({ data: { email: `${hex()}@example.test` } });
    const member = await db.membership.create({
      data: { workspaceId: w.id, userId: user.id, role: "CLIENT", clientId: company.id },
    });
    const read = await getCaptureSettings(
      { workspaceId: w.id, membershipId: member.id, role: "CLIENT", clientId: company.id },
      NOW,
      db,
    );
    expect(read).toEqual({ status: "denied" });
  });
});

describe("S81 inbound.prune", () => {
  it("deletes unmatched and rejected metadata older than 30 days, only in its workspace", async () => {
    const a = await workspace({ allow: ["client.example"] });
    const b = await workspace({ allow: ["client.example"] });
    const old = new Date(NOW.getTime() - 31 * 24 * 60 * 60 * 1000);
    const recent = new Date(NOW.getTime() - 29 * 24 * 60 * 60 * 1000);
    const make = (workspaceId: string, receivedAt: Date, outcome: "UNMATCHED" | "REJECTED_SENDER") =>
      db.inboundMessage.create({
        data: {
          workspaceId,
          channel: "EMAIL",
          dedupeKey: hex() + hex(),
          receivedAt,
          senderHash: hex(),
          outcome,
          reason: "x",
        },
      });
    const oldA = await make(a.id, old, "UNMATCHED");
    const oldA2 = await make(a.id, old, "REJECTED_SENDER");
    const recentA = await make(a.id, recent, "UNMATCHED");
    const oldB = await make(b.id, old, "UNMATCHED");
    await inboundPruneHandler(
      { workspaceId: a.id, kind: INBOUND_PRUNE_JOB, dedupeKey: hex(), attempts: 1, payload: null } as never,
      { now: NOW, db } as never,
    );
    const left = (await rowsOf(a.id)).map((r) => r.id);
    expect(left).toEqual([recentA.id]);
    expect(left).not.toContain(oldA.id);
    expect(left).not.toContain(oldA2.id);
    expect((await rowsOf(b.id)).map((r) => r.id)).toEqual([oldB.id]);
  });

  it("does nothing for a job without a workspace", async () => {
    await expect(
      inboundPruneHandler(
        { workspaceId: null, kind: INBOUND_PRUNE_JOB, dedupeKey: hex(), attempts: 1, payload: null } as never,
        { now: NOW, db } as never,
      ),
    ).resolves.toBeUndefined();
  });
});
