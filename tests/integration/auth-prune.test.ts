// E01 S103: old sign-up requests, sign-in links, sessions and counts are
// removed once a day; everything still in use stays.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { createDbClient } from "../../src/server/db";
import { pruneAuthRecords } from "../../src/server/identity";
import { runDueJobs } from "../../src/server/jobs";
import { AUTH_PRUNE_JOB } from "../../src/lib/auth-prune";
import { seedAuthPrune } from "../../src/server/jobs/auth-prune";
import { jobHandlers } from "../../src/server/jobs/handlers";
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

const DAY = 24 * 60 * 60 * 1000;

/** One of each kind of row, that ended (or will end) at `expires`. */
async function rows(expires: Date, consumedAt: Date | null = null) {
  const id = randomUUID();
  const email = `${id}@example.test`;
  const user = await db.user.create({ data: { email } });
  await db.signUpRequest.create({
    data: { tokenHash: id, email, businessName: "Studio", name: "Asha", expires, consumedAt },
  });
  await db.verificationToken.create({ data: { identifier: email, token: id, expires, consumedAt } });
  await db.session.create({ data: { userId: user.id, sessionToken: id, expires } });
  await db.rateLimit.create({ data: { key: id, hits: 1, resetsAt: expires } });
  await db.emailChange.create({
    data: { userId: user.id, email: `new-${email}`, tokenHash: id, expires, consumedAt },
  });
  return async () => ({
    change: await db.emailChange.count({ where: { tokenHash: id } }),
    signUp: await db.signUpRequest.count({ where: { tokenHash: id } }),
    link: await db.verificationToken.count({ where: { token: id } }),
    session: await db.session.count({ where: { sessionToken: id } }),
    count: await db.rateLimit.count({ where: { key: id } }),
    user: await db.user.count({ where: { email } }),
  });
}

it("removes each kind after its own time, used or not, and never the person", async () => {
  const now = new Date("2026-12-22T10:00:00Z");
  const at = (days: number) => new Date(now.getTime() + days * DAY);
  const old = await rows(at(-7.01));
  const oldUsed = await rows(at(-7.01), at(-7.02));
  const recent = await rows(at(-6.99), at(-7));
  const justEnded = await rows(at(-0.5));
  const live = await rows(at(1));

  await pruneAuthRecords(now, db);
  await pruneAuthRecords(now, db);

  const gone = { signUp: 0, link: 0, change: 0, session: 0, count: 0, user: 1 };
  expect(await old()).toEqual(gone);
  expect(await oldUsed()).toEqual(gone);
  expect(await recent()).toEqual({ ...gone, signUp: 1, link: 1, change: 1 });
  expect(await justEnded()).toEqual({ ...gone, signUp: 1, link: 1, change: 1, count: 1 });
  expect(await live()).toEqual({ signUp: 1, link: 1, change: 1, session: 1, count: 1, user: 1 });
});

it("the job removes sign-in and sign-up emails after a week, and no email of a workspace (E11 S96)", async () => {
  const email = async (days: number, workspaceId: string | null) => {
    const { id } = await db.outboundEmail.create({
      data: {
        to: "a@example.test",
        subject: "s",
        body: "b",
        status: "SENT",
        workspaceId,
        createdAt: new Date(Date.now() - days * DAY),
      },
    });
    return () => db.outboundEmail.count({ where: { id } });
  };
  const old = await email(7.01, null);
  const recent = await email(6.99, null);
  const oldOfWorkspace = await email(400, randomUUID());

  await seedAuthPrune(new Date("2031-04-01T03:00:00Z"), db);
  await runDueJobs({ now: new Date("2031-04-01T03:00:00Z"), handlers: jobHandlers(), db });

  expect([await old(), await recent(), await oldOfWorkspace()]).toEqual([0, 1, 1]);
  await db.scheduledJob.deleteMany({ where: { kind: AUTH_PRUNE_JOB } });
});

it("runs once a day from the scheduler, and a clock set ahead removes nothing in use", async () => {
  const live = await rows(new Date(Date.now() + DAY));
  const old = await rows(new Date(Date.now() - 8 * DAY));
  const ahead = new Date("2031-05-01T03:00:00Z");
  expect(await seedAuthPrune(ahead, db)).toBe(1);
  expect(await seedAuthPrune(new Date("2031-05-01T21:00:00Z"), db)).toBe(0);
  expect(await runDueJobs({ now: ahead, handlers: jobHandlers(), db })).toMatchObject({ done: 1, failed: 0 });
  expect((await old()).signUp).toBe(0);
  expect(await live()).toEqual({ signUp: 1, link: 1, change: 1, session: 1, count: 1, user: 1 });
  expect((await db.scheduledJob.findFirstOrThrow({ where: { kind: AUTH_PRUNE_JOB } })).status).toBe("DONE");
  expect(await seedAuthPrune(new Date("2031-05-02T03:00:00Z"), db)).toBe(1);
});
