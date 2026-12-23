// E11 S142: correcting a name or an email address. Who may; a new address counts
// only once its link is used; what the link does and when it does nothing; no hint
// about accounts of other workspaces; limits; races; and what else follows the
// address (sign-in links, invitations, waiting messages, sender rules).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { deactivateClientUser, reactivateClientUser } from "../../src/server/auth/client-users";
import {
  changeEmail,
  correctDetails,
  correctName,
  getOwnPendingEmail,
  inspectEmailLink,
  keepEmail,
  redeemEmailLink,
  resendEmailChange,
} from "../../src/server/auth/details";
import { inspectInviteLink } from "../../src/server/auth/invites";
import { inspectSignInLink, prepareSignInLink } from "../../src/server/auth/links";
import { inspectSignUpLink } from "../../src/server/auth/sign-up";
import { deactivateMember, listTeam, reactivateMember } from "../../src/server/auth/team";
import { createDbClient } from "../../src/server/db";
import { findActiveActor, type Actor } from "../../src/server/identity";
import { companyFor } from "../support/client-user";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

// Its own database: other test files empty the outbox while they run.
const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
beforeAll(() => createMigratedDatabase(url, configured));
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
});

const HOUR = 60 * 60 * 1000;
let logged: string[];
beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "s".repeat(40));
  vi.stubEnv("AUTH_URL", "http://app.example.test");
  vi.stubEnv("EMAIL_PROVIDER", "fake");
  logged = [];
  for (const method of ["error", "warn", "log"] as const) {
    vi.spyOn(console, method).mockImplementation((...parts) => {
      logged.push(parts.map(String).join(" "));
    });
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const address = (label = "new") => `${label}-${randomUUID().slice(0, 8)}@example.test`;

async function member(role: Actor["role"] = "ADMIN", workspaceId?: string, name = "Priya Sharma") {
  workspaceId ??= (await db.workspace.create({ data: { name: "Brightside Studio" } })).id;
  const user = await db.user.create({ data: { email: address("p"), name } });
  await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId: await companyFor(db, workspaceId, role) },
  });
  return (await findActiveActor({ userId: user.id }, db))!;
}

/** An Admin and one more person of the same workspace. */
async function pair(role: Actor["role"] = "MEMBER") {
  const admin = await member();
  return { admin, person: await member(role, admin.workspaceId, "Neha Iyer") };
}

const userOf = (actor: Actor) => db.user.findUniqueOrThrow({ where: { id: actor.userId } });
const mails = (to: string) =>
  db.outboundEmail.findMany({ where: { to }, orderBy: { createdAt: "asc" } });
async function tokenTo(email: string) {
  const mail = (await mails(email)).at(-1)!;
  return new URL(mail.body.match(/^https?:\/\/\S+$/m)![0]).searchParams.get("token")!;
}

/** Asks for a new address and returns it with the token of its link. */
async function ask(actor: Actor, target = actor, email = address()) {
  expect(await changeEmail(actor, target.membershipId, email, {}, db)).toEqual({ status: "sent", email });
  return { email, token: await tokenTo(email) };
}

/** What the database holds about these people; to show that nothing changed. */
const stored = async (...actors: Actor[]) =>
  JSON.stringify([
    await db.user.findMany({ where: { id: { in: actors.map((a) => a.userId) } }, orderBy: { id: "asc" } }),
    await db.emailChange.findMany({ where: { userId: { in: actors.map((a) => a.userId) } } }),
    await db.formerDetail.findMany({ where: { userId: { in: actors.map((a) => a.userId) } } }),
  ]);

describe("a name", () => {
  it.each(["ADMIN", "MANAGER", "MEMBER", "GUEST", "CLIENT"] as const)(
    "is corrected by the person themself (%s), and the one before is kept",
    async (role) => {
      const { admin } = await pair();
      const me = await member(role, admin.workspaceId, "Neha Iyre");
      expect(await correctName(me, me.membershipId, "  Neha Iyer ", db)).toEqual({ status: "ok", name: "Neha Iyer" });
      expect((await userOf(me)).name).toBe("Neha Iyer");
      // Saving the same again, or going back and forth, keeps each once.
      await correctName(me, me.membershipId, "Neha Iyer", db);
      await correctName(me, me.membershipId, "Neha Iyre", db);
      await correctName(me, me.membershipId, "Neha Iyer", db);
      const former = await db.formerDetail.findMany({ where: { userId: me.userId } });
      expect(former.map((row) => row.name).sort()).toEqual(["Neha Iyer", "Neha Iyre"]);
      expect(former.every((row) => row.email === null)).toBe(true);
    },
  );

  it("follows the rules of sign-up", async () => {
    const me = await member();
    const before = await stored(me);
    expect(await correctName(me, me.membershipId, " \u200b ", db)).toEqual({ status: "invalid", error: "Enter your name." });
    expect(await correctName(me, me.membershipId, "n".repeat(101), db)).toEqual({
      status: "invalid",
      error: "Use 100 characters or fewer.",
    });
    for (const typed of [undefined, null, 4, {}, "Neha\u0000"]) {
      await expect(correctName(me, me.membershipId, typed, db)).rejects.toThrow("Not a name.");
    }
    expect(await stored(me)).toBe(before);
  });

  it("of someone who had none keeps nothing", async () => {
    const me = await member();
    await db.user.update({ where: { id: me.userId }, data: { name: null } });
    await correctName(me, me.membershipId, "Priya", db);
    expect(await db.formerDetail.count({ where: { userId: me.userId } })).toBe(0);
  });
});

describe("who may correct somebody else", () => {
  const steps = (by: Actor, id: unknown) => [
    () => correctName(by, id, "Hostile", db),
    () => changeEmail(by, id, address(), {}, db),
    () => resendEmailChange(by, id, db),
    () => keepEmail(by, id, db),
    () => correctDetails(by, id, { name: "Hostile", email: address(), shownEmail: "" }, db),
  ];

  it.each(["MANAGER", "MEMBER", "GUEST", "CLIENT"] as const)("not a %s", async (role) => {
    const { admin, person } = await pair();
    const by = await member(role, admin.workspaceId);
    await ask(person);
    const before = await stored(admin, person);
    for (const step of steps(by, person.membershipId)) expect(await step()).toEqual({ status: "forbidden" });
    expect(await stored(admin, person)).toBe(before);
  });

  it("not an Admin who has lost the role, or a signed-in person since deactivated", async () => {
    const { admin, person } = await pair();
    const other = await member("ADMIN", admin.workspaceId);
    await db.membership.update({ where: { id: other.membershipId }, data: { role: "MEMBER" } });
    expect(await correctName(other, person.membershipId, "Hostile", db)).toEqual({ status: "forbidden" });
    await db.membership.update({ where: { id: other.membershipId }, data: { deactivatedAt: new Date() } });
    expect(await correctName(other, other.membershipId, "Hostile", db)).toEqual({ status: "forbidden" });
    expect((await userOf(person)).name).toBe("Neha Iyer");
    expect((await userOf(other)).name).toBe("Priya Sharma");
  });

  it("not an Admin for a client user, another workspace, or an id that is none", async () => {
    const { admin } = await pair();
    const client = await member("CLIENT", admin.workspaceId);
    const elsewhere = (await pair()).person;
    const before = await stored(client, elsewhere);
    for (const id of [client.membershipId, elsewhere.membershipId, randomUUID(), "", "a\u0000b"]) {
      expect(await correctName(admin, id, "Hostile", db)).toEqual({ status: "not-found" });
      expect(await changeEmail(admin, id, address(), {}, db)).toEqual({ status: "not-found" });
      expect(await keepEmail(admin, id, db)).toEqual({ status: "not-found" });
    }
    for (const id of [undefined, null, 4, {}]) {
      expect(await correctName(admin, id, "Hostile", db)).toEqual({ status: "forbidden" });
    }
    expect(await stored(client, elsewhere)).toBe(before);
  });

  it("nobody, once the person is deactivated or erased", async () => {
    const { admin, person } = await pair();
    await deactivateMember(admin, person.membershipId, db);
    const input = { name: "Hostile", email: person.email, shownEmail: person.email };
    expect(await correctDetails(admin, person.membershipId, input, db)).toEqual({ status: "deactivated" });
    await db.user.update({ where: { id: person.userId }, data: { erasedAt: new Date() } });
    expect(await correctDetails(admin, person.membershipId, input, db)).toEqual({ status: "not-found" });
    expect((await userOf(person)).name).toBe("Neha Iyer");
  });
});

describe("a new address", () => {
  it("changes nothing until its link is used; the old address is warned without naming it", async () => {
    const me = await member("CLIENT");
    const { email } = await ask(me, me, address("neha"));
    expect((await userOf(me)).email).toBe(me.email);
    const pending = await getOwnPendingEmail(me, db);
    expect(pending).toMatchObject({ email, emailFailed: false, membershipId: me.membershipId });
    expect(Math.abs(pending!.expires.getTime() - Date.now() - 24 * HOUR)).toBeLessThan(HOUR / 60);
    const [warning] = await mails(me.email);
    expect(warning.subject).toBe("Your Open Task email address is about to change");
    expect(warning.body).not.toContain(email);
    // Neither is stored with the workspace, so the daily clean-up removes them.
    expect([warning.workspaceId, (await mails(email))[0].workspaceId]).toEqual([null, null]);
    // The link itself is not in the database, only its hash.
    const [row] = await db.emailChange.findMany({ where: { userId: me.userId } });
    expect(row.tokenHash).not.toBe(await tokenTo(email));
  });

  it("is refused when it is no address or the one they have", async () => {
    const { admin, person } = await pair();
    const same = { status: "invalid", error: "This is already your email address." };
    expect(await changeEmail(person, person.membershipId, ` ${person.email.toUpperCase()} `, {}, db)).toEqual(same);
    expect(await changeEmail(person, person.membershipId, "neha", {}, db)).toMatchObject({ status: "invalid" });
    expect(await changeEmail(admin, person.membershipId, person.email, {}, db)).toEqual({
      status: "invalid",
      error: "This is already their email address.",
    });
    expect(await db.emailChange.count({ where: { userId: person.userId } })).toBe(0);
    expect(await mails(person.email)).toEqual([]);
  });

  it("with an account elsewhere gets the same answer, and only its own mailbox learns why", async () => {
    const { admin, person } = await pair();
    const stranger = await member();
    const free = address();
    expect(await changeEmail(person, person.membershipId, stranger.email, {}, db)).toEqual({
      status: "sent",
      email: stranger.email,
    });
    const taken = await getOwnPendingEmail(person, db);
    await changeEmail(person, person.membershipId, free, {}, db);
    const open = await getOwnPendingEmail(person, db);
    expect({ ...taken, email: "", expires: 0 }).toEqual({ ...open, email: "", expires: 0 });
    const [mail] = await mails(stranger.email);
    expect(mail.subject).toBe("This address already has an Open Task account");
    expect(mail.body).not.toMatch(/https?:/);
    expect(mail.body).not.toContain("Brightside");
    // An Admin is not told either.
    const other = await member("MEMBER", admin.workspaceId);
    expect(await changeEmail(admin, other.membershipId, stranger.email, {}, db)).toMatchObject({ status: "sent" });
  });

  it("of a colleague is named to an Admin only", async () => {
    const { admin, person } = await pair();
    const colleague = await member("GUEST", admin.workspaceId, "Kabir Mehta");
    expect(await changeEmail(admin, person.membershipId, colleague.email, {}, db)).toEqual({
      status: "invalid",
      error: "Kabir Mehta already uses this address.",
    });
    for (const role of ["MANAGER", "MEMBER", "GUEST", "CLIENT"] as const) {
      const me = await member(role, admin.workspaceId);
      expect(await changeEmail(me, me.membershipId, colleague.email, {}, db), role).toEqual({
        status: "sent",
        email: colleague.email,
      });
    }
  });

  it("can be asked for 5 times in an hour, for each person and for each address", async () => {
    const { admin, person } = await pair();
    const tooMany = {
      status: "invalid",
      error: "You have asked for this several times. Please try again in an hour.",
    };
    for (let i = 0; i < 5; i += 1) await ask(person);
    const last = await getOwnPendingEmail(person, db);
    expect(await changeEmail(person, person.membershipId, address(), {}, db)).toEqual(tooMany);
    // The one that waits keeps working, and an Admin is held by the same count.
    expect(await getOwnPendingEmail(person, db)).toEqual(last);
    expect(await resendEmailChange(admin, person.membershipId, db)).toEqual(tooMany);

    const target = address("victim");
    for (let i = 0; i < 5; i += 1) {
      const someone = await member();
      expect(await changeEmail(someone, someone.membershipId, target, {}, db)).toMatchObject({ status: "sent" });
    }
    const sixth = await member();
    expect(await changeEmail(sixth, sixth.membershipId, target, {}, db)).toEqual(tooMany);
    expect(await mails(target)).toHaveLength(5);
  });

  it("whose email did not go still waits, and says so until it is sent again", async () => {
    const me = await member();
    const email = address();
    await db.$executeRawUnsafe(
      `CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql
       AS $$ BEGIN RAISE EXCEPTION 'refused for a test'; END $$`,
    );
    await db.$executeRawUnsafe(
      `CREATE TRIGGER refuse BEFORE INSERT ON outbound_emails
       FOR EACH STATEMENT EXECUTE FUNCTION refuse()`,
    );
    try {
      expect(await changeEmail(me, me.membershipId, email, {}, db)).toEqual({ status: "not-sent", email });
    } finally {
      await db.$executeRawUnsafe("DROP FUNCTION refuse() CASCADE");
    }
    expect(await getOwnPendingEmail(me, db)).toMatchObject({ email, emailFailed: true });
    expect(logged.join("\n")).toContain("email-change-not-sent");
    expect(logged.join("\n")).not.toContain(email);
    expect(await mails(me.email)).toEqual([]);
    // The warning had not gone either, so it goes now; and only once.
    expect(await resendEmailChange(me, me.membershipId, db)).toEqual({ status: "sent", email });
    expect(await getOwnPendingEmail(me, db)).toMatchObject({ email, emailFailed: false });
    expect(await mails(me.email)).toHaveLength(1);
    expect(await resendEmailChange(me, me.membershipId, db)).toEqual({ status: "sent", email });
    expect(await mails(me.email)).toHaveLength(1);
  });
});

describe("the link", () => {
  it("changes the address: sign-in with the new one only, and signed out everywhere", async () => {
    const { admin, person } = await pair();
    await db.session.create({
      data: { sessionToken: randomUUID(), userId: person.userId, expires: new Date(Date.now() + HOUR) },
    });
    const mine = await db.session.create({
      data: { sessionToken: randomUUID(), userId: admin.userId, expires: new Date(Date.now() + HOUR) },
    });
    await (await prepareSignInLink(person.email, db))();
    const oldLink = await tokenTo(person.email);
    expect(await inspectSignInLink(oldLink, db)).toMatchObject({ status: "valid" });
    const { email, token } = await ask(admin, person);
    expect(await inspectEmailLink(token, db)).toEqual({ status: "valid", email, businessName: "Brightside Studio" });
    // Looking does not use it.
    expect((await userOf(person)).email).toBe(person.email);

    expect(await redeemEmailLink(token, db)).toEqual({ status: "changed", email });

    expect(await userOf(person)).toMatchObject({ email, name: "Neha Iyer" });
    expect((await userOf(person)).emailVerified).not.toBeNull();
    expect(await db.session.count({ where: { userId: person.userId } })).toBe(0);
    expect(await db.session.count({ where: { id: mine.id } })).toBe(1);
    expect(await inspectSignInLink(oldLink, db)).toEqual({ status: "expired" });
    const before = (await mails(person.email)).length;
    await (await prepareSignInLink(person.email, db))();
    expect(await mails(person.email)).toHaveLength(before);
    await (await prepareSignInLink(email, db))();
    expect(await inspectSignInLink(await tokenTo(email), db)).toEqual({ status: "valid", email });
    expect(await db.formerDetail.findMany({ where: { userId: person.userId } })).toMatchObject([
      { email: person.email, name: null },
    ]);
    expect(await getOwnPendingEmail(person, db)).toBeNull();
    // The second time, it says so and changes nothing.
    expect(await redeemEmailLink(token, db)).toEqual({ status: "used" });
  });

  it("does nothing when it is too old, replaced, cancelled or no link at all", async () => {
    const me = await member();
    const first = await ask(me);
    const second = await ask(me);
    expect(await redeemEmailLink(first.token, db)).toEqual({ status: "cancelled" });
    expect(await resendEmailChange(me, me.membershipId, db)).toEqual({ status: "sent", email: second.email });
    expect(await redeemEmailLink(second.token, db)).toEqual({ status: "cancelled" });
    const third = await tokenTo(second.email);
    expect(await inspectEmailLink(third, db)).toMatchObject({ status: "valid" });
    expect(await keepEmail(me, me.membershipId, db)).toEqual({ status: "ok", email: me.email });
    expect(await keepEmail(me, me.membershipId, db)).toEqual({ status: "ok", email: me.email });
    expect(await redeemEmailLink(third, db)).toEqual({ status: "cancelled" });
    expect(await resendEmailChange(me, me.membershipId, db)).toEqual({ status: "gone" });

    const late = await ask(me);
    await db.emailChange.updateMany({
      where: { userId: me.userId, cancelledAt: null },
      data: { expires: new Date(Date.now() - 1) },
    });
    expect(await redeemEmailLink(late.token, db)).toEqual({ status: "expired" });
    expect(await getOwnPendingEmail(me, db)).toBeNull();
    for (const token of ["", "nonsense", "0".repeat(64), undefined, null, 4, {}]) {
      expect(await redeemEmailLink(token, db)).toEqual({ status: "expired" });
    }
    expect((await userOf(me)).email).toBe(me.email);
  });

  it("is no link of another kind, and no other link works as one", async () => {
    const me = await member();
    const { token } = await ask(me);
    expect(await inspectSignInLink(token, db)).toEqual({ status: "expired" });
    expect(await inspectSignUpLink(token, db)).toEqual({ status: "expired" });
    expect(await inspectInviteLink(token, db)).toEqual({ status: "expired" });
    await (await prepareSignInLink(me.email, db))();
    expect(await inspectEmailLink(await tokenTo(me.email), db)).toEqual({ status: "expired" });
  });

  it("does nothing when the address got an account in the meantime", async () => {
    const me = await member();
    const { email, token } = await ask(me);
    await db.user.create({ data: { email } });
    expect(await inspectEmailLink(token, db)).toEqual({ status: "in-use", email });
    expect(await redeemEmailLink(token, db)).toEqual({ status: "in-use", email });
    expect((await userOf(me)).email).toBe(me.email);
  });

  it.each(["MEMBER", "CLIENT"] as const)(
    "dies when the person is deactivated, also after they are let back in (%s)",
    async (role) => {
      const { admin, person } = await pair(role);
      const { token } = await ask(person);
      if (role === "CLIENT") {
        const { clientId } = await db.membership.findUniqueOrThrow({ where: { id: person.membershipId } });
        expect(await deactivateClientUser(admin, clientId, person.membershipId, db)).toMatchObject({ status: "ok" });
        expect(await redeemEmailLink(token, db)).toEqual({ status: "cancelled" });
        await reactivateClientUser(admin, clientId, person.membershipId, db);
      } else {
        await deactivateMember(admin, person.membershipId, db);
        expect(await redeemEmailLink(token, db)).toEqual({ status: "cancelled" });
        await reactivateMember(admin, person.membershipId, db);
      }
      expect(await redeemEmailLink(token, db)).toEqual({ status: "cancelled" });
      expect((await userOf(person)).email).toBe(person.email);
    },
  );

  it("used twice at once changes the address once; two people after one address, one gets it", async () => {
    const me = await member();
    const { email, token } = await ask(me);
    const both = await Promise.all([redeemEmailLink(token, db), redeemEmailLink(token, db)]);
    expect(both.map((r) => r.status).sort()).toEqual(["changed", "used"]);
    expect(await db.formerDetail.count({ where: { userId: me.userId } })).toBe(1);
    expect((await userOf(me)).email).toBe(email);

    const [a, b] = [await member(), await member()];
    const target = address("both");
    const [first, second] = [await ask(a, a, target), await ask(b, b, target)];
    const race = await Promise.all([redeemEmailLink(first.token, db), redeemEmailLink(second.token, db)]);
    expect(race.map((r) => r.status).sort()).toEqual(["changed", "in-use"]);
    expect(await db.user.count({ where: { email: target } })).toBe(1);
  });

  it("asked for twice at once leaves one that waits", async () => {
    const me = await member();
    await Promise.all([1, 2, 3].map(() => changeEmail(me, me.membershipId, address(), {}, db)));
    expect(
      await db.emailChange.count({ where: { userId: me.userId, consumedAt: null, cancelledAt: null } }),
    ).toBe(1);
  });
});

describe("what follows the address", () => {
  it("messages that wait, a pending invitation here and the sender rule; nothing of anyone else", async () => {
    const { admin, person } = await pair();
    const other = await member();
    const mail = (status: "PENDING" | "FAILED" | "SENT", workspaceId = admin.workspaceId, to = person.email) =>
      db.outboundEmail.create({ data: { workspaceId, to, subject: "s", body: "b", status } });
    const [waits, failed, sent, elsewhere] = [
      await mail("PENDING"),
      await mail("FAILED"),
      await mail("SENT"),
      await mail("PENDING", other.workspaceId),
    ];
    const email = address();
    const invite = (by: Actor) =>
      db.invitation.create({
        data: {
          workspaceId: by.workspaceId,
          email,
          role: "MEMBER",
          invitedById: by.membershipId,
          tokenHash: randomUUID(),
          expires: new Date(Date.now() + HOUR),
        },
      });
    const [here, there] = [await invite(admin), await invite(other)];
    const rule = await db.allowedSender.create({
      data: { workspaceId: admin.workspaceId, kind: "EMAIL", value: person.email, membershipId: person.membershipId },
    });
    const { token } = await ask(person, person, email);
    expect(await redeemEmailLink(token, db)).toEqual({ status: "changed", email });

    const to = async (id: string) => (await db.outboundEmail.findUniqueOrThrow({ where: { id } })).to;
    expect([await to(waits.id), await to(failed.id)]).toEqual([email, email]);
    expect([await to(sent.id), await to(elsewhere.id)]).toEqual([person.email, person.email]);
    expect(await db.invitation.findUnique({ where: { id: here.id } })).toBeNull();
    expect(await db.invitation.findUnique({ where: { id: there.id } })).not.toBeNull();
    expect((await db.allowedSender.findUniqueOrThrow({ where: { id: rule.id } })).value).toBe(email);

    // Back to the old address: its rule exists already, so only that one is left.
    await db.allowedSender.create({
      data: { workspaceId: admin.workspaceId, kind: "EMAIL", value: person.email },
    });
    const me = (await findActiveActor({ userId: person.userId }, db))!;
    const back = await ask(me, me, person.email);
    expect(await redeemEmailLink(back.token, db)).toMatchObject({ status: "changed" });
    const rules = await db.allowedSender.findMany({ where: { workspaceId: admin.workspaceId } });
    expect(rules.map((r) => r.value)).toEqual([person.email]);
  });
});

describe("the People page", () => {
  it("shows an Admin who waits, and nobody of another workspace", async () => {
    const { admin, person } = await pair();
    const stranger = await member();
    await ask(stranger);
    const { email } = await ask(admin, person);
    const team = (await listTeam(admin, db))!;
    expect(team.people.map((p) => [p.id, p.pending?.email ?? null]).sort()).toEqual(
      [[admin.membershipId, null], [person.membershipId, email]].sort(),
    );
  });

  it("saves both together, or nothing while one cannot be used", async () => {
    const { admin, person } = await pair();
    const save = (name: unknown, email: unknown, shownEmail: unknown = person.email) =>
      correctDetails(admin, person.membershipId, { name, email, shownEmail }, db);
    const before = await stored(person);
    expect(await save("", person.email)).toEqual({ status: "invalid", field: "name", error: "Enter a name." });
    expect(await save("Neha", "")).toEqual({ status: "invalid", field: "email", error: "Enter an email address." });
    expect(await save("Neha", admin.email)).toEqual({
      status: "invalid",
      field: "email",
      error: "Priya Sharma already uses this address.",
    });
    expect(await stored(person)).toBe(before);

    expect(await save("Neha Rao", person.email)).toEqual({ status: "ok", name: "Neha Rao", link: null });
    const email = address();
    expect(await save("Neha Iyer Rao", email)).toEqual({
      status: "ok",
      name: "Neha Iyer Rao",
      link: { status: "sent", email },
    });
    expect((await mails(email))[0].body).toContain("An Admin of Brightside Studio");
    expect((await mails(person.email))[0].body).toContain("An Admin of Brightside Studio");
    // The person confirmed while the dialog was open: its unchanged field undoes nothing.
    await redeemEmailLink(await tokenTo(email), db);
    expect(await save("Neha R", person.email)).toEqual({ status: "ok", name: "Neha R", link: null });
    expect(await userOf(person)).toMatchObject({ email, name: "Neha R" });
  });
});
