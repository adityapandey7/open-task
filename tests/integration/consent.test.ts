// E11 S92: the privacy notice gate and consent records against a real database:
// acceptance is recorded with version and time, a new version asks again, nobody
// can record for someone else, the history cannot be changed, and withdrawing
// WhatsApp consent stops messaging in the same transaction.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { PRIVACY_NOTICE_VERSION } from "../../src/lib/privacy-notice";
import {
  acceptPrivacyNotice,
  getOwnPrivacy,
  noticeRequired,
} from "../../src/server/auth/privacy";
import { saveOwnProfile, setOwnWhatsApp } from "../../src/server/auth/profile";
import { createDbClient } from "../../src/server/db";
import {
  findNoticeAcceptance,
  listWhatsAppChoices,
  recordNoticeAcceptance,
} from "../../src/server/identity";
import {
  FakeWhatsAppProvider,
  retryWhatsApp,
  sendWhatsApp,
} from "../../src/server/whatsapp";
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

const address = () => `c-${randomUUID().replaceAll("-", "").slice(0, 16)}@example.test`;
const newUser = (data: { phone?: string; whatsappOptInAt?: Date } = {}) =>
  db.user.create({ data: { email: address(), ...data } });
const records = (userId: string) =>
  db.consentRecord.findMany({ where: { userId }, orderBy: { recordedAt: "asc" } });
const queue = (userId: string, status: "PENDING" | "FAILED" | "SENT" | "SENDING") =>
  db.outboundWhatsApp.create({
    data: { userId, template: "approval_request", params: { link: "https://x.test/a" }, status },
  });
const statusOf = async (id: string) =>
  (await db.outboundWhatsApp.findUniqueOrThrow({ where: { id } })).status;

const PHONE = "+919876543210";
const OPTED_IN = new Date("2026-12-01T00:00:00Z");

describe("accepting the privacy notice", () => {
  it("is required until it is accepted, then recorded with version and time", async () => {
    const person = await newUser();
    expect(await noticeRequired({ userId: person.id }, undefined, db)).toBe(true);
    expect(await findNoticeAcceptance(person.id, db)).toBeNull();

    const before = Date.now();
    expect(await acceptPrivacyNotice({ userId: person.id }, PRIVACY_NOTICE_VERSION, db)).toEqual({
      status: "ok",
    });
    const after = Date.now();

    const [record, ...rest] = await records(person.id);
    expect(rest).toEqual([]);
    expect(record).toMatchObject({
      userId: person.id,
      kind: "PRIVACY_NOTICE",
      action: "ACCEPTED",
      version: PRIVACY_NOTICE_VERSION,
    });
    expect(record.recordedAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(record.recordedAt.getTime()).toBeLessThanOrEqual(after + 1000);
    expect(await noticeRequired({ userId: person.id }, undefined, db)).toBe(false);
    expect(await getOwnPrivacy({ userId: person.id }, db)).toMatchObject({
      accepted: { version: PRIVACY_NOTICE_VERSION, at: record.recordedAt },
      queued: 0,
    });
  });

  it("asks again when a newer version is in force, and keeps the old record", async () => {
    const person = await newUser();
    const actor = { userId: person.id };
    await acceptPrivacyNotice(actor, 1, db, 1);
    expect(await noticeRequired(actor, 1, db)).toBe(false);
    expect(await noticeRequired(actor, 2, db)).toBe(true);

    // Only the version in force can be accepted.
    expect(await acceptPrivacyNotice(actor, 1, db, 2)).toEqual({ status: "stale" });
    expect(await noticeRequired(actor, 2, db)).toBe(true);

    expect(await acceptPrivacyNotice(actor, 2, db, 2)).toEqual({ status: "ok" });
    expect(await noticeRequired(actor, 2, db)).toBe(false);
    expect((await records(person.id)).map((r) => r.version)).toEqual([1, 2]);
    expect(await findNoticeAcceptance(person.id, db)).toMatchObject({ version: 2 });
  });

  it.each([0, -1, 1.5, "1", null, undefined, {}, [1], Number.NaN, 2])(
    "records nothing for the version %j, which is not the one in force",
    async (version) => {
      const person = await newUser();
      expect(await acceptPrivacyNotice({ userId: person.id }, version, db, 1)).toEqual({
        status: "stale",
      });
      expect(await records(person.id)).toEqual([]);
    },
  );

  it("records for the signed-in person and nobody else", async () => {
    const mine = await newUser();
    const theirs = await newUser();
    await acceptPrivacyNotice({ userId: mine.id }, PRIVACY_NOTICE_VERSION, db);

    expect(await records(theirs.id)).toEqual([]);
    expect(await noticeRequired({ userId: theirs.id }, undefined, db)).toBe(true);
    expect(await findNoticeAcceptance(theirs.id, db)).toBeNull();
    expect(await getOwnPrivacy({ userId: theirs.id }, db)).toEqual({ accepted: null, queued: 0 });
  });

  it.each([randomUUID(), "", " ", "a\0b", undefined, null, 7])(
    "records nothing for a user that does not exist (%j)",
    async (userId) => {
      const before = await db.consentRecord.count();
      await expect(
        acceptPrivacyNotice({ userId: userId as never }, PRIVACY_NOTICE_VERSION, db),
      ).rejects.toThrow();
      expect(await db.consentRecord.count()).toBe(before);
    },
  );

  it("writes one record however many times, or at once, it is accepted", async () => {
    const person = await newUser();
    const actor = { userId: person.id };
    await Promise.all(
      Array.from({ length: 6 }, () => acceptPrivacyNotice(actor, PRIVACY_NOTICE_VERSION, db)),
    );
    await acceptPrivacyNotice(actor, PRIVACY_NOTICE_VERSION, db);
    expect(await records(person.id)).toHaveLength(1);
    expect(await recordNoticeAcceptance(person.id, PRIVACY_NOTICE_VERSION, db)).toBe("already");
  });
});

describe("the consent history", () => {
  it("cannot be changed, deleted or emptied, even by the database owner", async () => {
    const person = await newUser();
    await acceptPrivacyNotice({ userId: person.id }, PRIVACY_NOTICE_VERSION, db);
    const [record] = await records(person.id);

    await expect(
      db.consentRecord.update({ where: { id: record.id }, data: { version: 9 } }),
    ).rejects.toThrow(/append-only/);
    await expect(db.consentRecord.delete({ where: { id: record.id } })).rejects.toThrow(
      /append-only/,
    );
    await expect(db.$executeRawUnsafe("TRUNCATE consent_records")).rejects.toThrow(
      /append-only/,
    );
    await expect(
      db.$executeRawUnsafe("UPDATE consent_records SET recorded_at = now()"),
    ).rejects.toThrow(/append-only/);
    expect(await records(person.id)).toEqual([record]);
  });

  it("refuses a kind and an action that do not belong together", async () => {
    const person = await newUser();
    await expect(
      db.consentRecord.create({
        data: { userId: person.id, kind: "PRIVACY_NOTICE", action: "WITHDRAWN", version: 1 },
      }),
    ).rejects.toThrow();
    await expect(
      db.consentRecord.create({
        data: { userId: person.id, kind: "WHATSAPP", action: "ACCEPTED", version: 1 },
      }),
    ).rejects.toThrow();
    await expect(
      db.consentRecord.create({
        data: { userId: person.id, kind: "TERMS", action: "WITHDRAWN", version: 1 },
      }),
    ).rejects.toThrow();
    await expect(
      db.consentRecord.create({
        data: { userId: person.id, kind: "WHATSAPP", action: "GRANTED", version: 0 },
      }),
    ).rejects.toThrow();
  });
});

describe("withdrawing WhatsApp consent", () => {
  it("records the withdrawal and skips queued messages in the same save", async () => {
    const person = await newUser({ phone: PHONE, whatsappOptInAt: OPTED_IN });
    const other = await newUser({ phone: "+919876500000", whatsappOptInAt: OPTED_IN });
    const pending = await queue(person.id, "PENDING");
    const failed = await queue(person.id, "FAILED");
    const sent = await queue(person.id, "SENT");
    const theirs = await queue(other.id, "PENDING");
    const now = new Date("2026-12-22T10:32:00Z");

    const result = await saveOwnProfile(
      { userId: person.id },
      { phone: "9876543210", whatsapp: false },
      db,
      now,
    );

    expect(result).toMatchObject({ status: "ok", skipped: 2 });
    const user = await db.user.findUniqueOrThrow({ where: { id: person.id } });
    expect(user.whatsappOptOutAt).toEqual(now);
    expect(await records(person.id)).toMatchObject([
      { kind: "WHATSAPP", action: "WITHDRAWN", version: PRIVACY_NOTICE_VERSION },
    ]);
    expect(await statusOf(pending.id)).toBe("SKIPPED");
    expect(await statusOf(failed.id)).toBe("SKIPPED");
    expect(await statusOf(sent.id)).toBe("SENT");
    expect(await statusOf(theirs.id)).toBe("PENDING");
    expect(await records(other.id)).toEqual([]);
    expect(await getOwnPrivacy({ userId: person.id }, db)).toMatchObject({ queued: 0 });
  });

  it("stops messaging: the sender skips with no provider call and no row", async () => {
    const person = await newUser({ phone: PHONE, whatsappOptInAt: OPTED_IN });
    const provider = new FakeWhatsAppProvider();
    const queued = await queue(person.id, "PENDING");

    await setOwnWhatsApp({ userId: person.id }, false, db, new Date("2026-12-22T10:32:00Z"));

    const rowsBefore = await db.outboundWhatsApp.count({ where: { userId: person.id } });
    const sent = await sendWhatsApp(
      { recipient: { userId: person.id }, template: "approval_request", params: { link: "x" } },
      { db, provider },
    );
    expect(sent).toBe("skipped-no-consent");
    expect(provider.sent).toEqual([]);
    expect(await db.outboundWhatsApp.count({ where: { userId: person.id } })).toBe(rowsBefore);

    // A retry of the message that was queued does not send it either.
    expect(await retryWhatsApp(queued.id, { db, provider })).toBeNull();
    expect(provider.sent).toEqual([]);
    expect(await statusOf(queued.id)).toBe("SKIPPED");
  });

  it("counts clearing the number as a withdrawal", async () => {
    const person = await newUser({ phone: PHONE, whatsappOptInAt: OPTED_IN });
    const queued = await queue(person.id, "PENDING");

    const result = await saveOwnProfile(
      { userId: person.id },
      { phone: "", whatsapp: true },
      db,
      new Date("2026-12-22T10:32:00Z"),
    );

    expect(result).toMatchObject({ status: "ok", skipped: 1 });
    expect((await records(person.id)).map((r) => r.action)).toEqual(["WITHDRAWN"]);
    expect(await statusOf(queued.id)).toBe("SKIPPED");
  });

  it("keeps the whole history when consent is given again later", async () => {
    const person = await newUser({ phone: PHONE });
    const actor = { userId: person.id };

    expect(await setOwnWhatsApp(actor, true, db, new Date("2026-12-20T09:00:00Z"))).toMatchObject({
      status: "ok",
      skipped: 0,
    });
    expect(await setOwnWhatsApp(actor, false, db, new Date("2026-12-21T09:00:00Z"))).toMatchObject({
      status: "ok",
    });
    expect(await setOwnWhatsApp(actor, true, db, new Date("2026-12-22T09:00:00Z"))).toMatchObject({
      status: "ok",
    });

    expect((await listWhatsAppChoices(person.id, db)).map((r) => r.action)).toEqual([
      "GRANTED",
      "WITHDRAWN",
      "GRANTED",
    ]);
  });

  it("writes no record when nothing about consent changed", async () => {
    const person = await newUser({ phone: PHONE, whatsappOptInAt: OPTED_IN });
    await saveOwnProfile({ userId: person.id }, { phone: PHONE, whatsapp: true }, db);
    expect(await records(person.id)).toEqual([]);

    const off = await newUser();
    await saveOwnProfile({ userId: off.id }, { phone: "", whatsapp: false }, db);
    expect(await records(off.id)).toEqual([]);
  });

  it("turning on without a number is refused and records nothing", async () => {
    const person = await newUser();
    expect(await setOwnWhatsApp({ userId: person.id }, true, db)).toMatchObject({
      status: "needphone",
    });
    expect(await setOwnWhatsApp({ userId: person.id }, "yes", db)).toMatchObject({
      status: "invalid",
    });
    expect(await records(person.id)).toEqual([]);
  });

  it("changes nothing for a user that does not exist", async () => {
    const before = await db.consentRecord.count();
    expect(await setOwnWhatsApp({ userId: randomUUID() }, false, db)).toBeNull();
    expect(await db.consentRecord.count()).toBe(before);
  });
});
