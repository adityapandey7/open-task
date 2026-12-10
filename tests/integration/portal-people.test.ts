// S32: a client user lists their company's people by name, invites colleagues
// into that company only, and resends or cancels the invitations they sent.
import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
  vi,
} from "vitest";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { findActiveActor, type Actor } from "../../src/server/identity";
import {
  cancelPortalInvitation,
  getPortalPeople,
  invitePortalColleague,
  resendPortalInvitation,
} from "../../src/server/portal/people";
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

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "s".repeat(40));
  vi.stubEnv("AUTH_URL", "http://app.example.test");
  vi.stubEnv("EMAIL_PROVIDER", "fake");
  for (const method of ["error", "warn", "log"] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const DAY = 24 * 60 * 60 * 1000;
const address = (label: string) =>
  `${label}-${randomUUID().slice(0, 8)}@acmeretail.example`;

type Role = Actor["role"];

async function person(
  workspaceId: string,
  role: Role,
  name: string | null,
  clientId: string | null = null,
  email = address((name ?? "nameless").split(" ")[0].toLowerCase()),
): Promise<Actor> {
  const user = await db.user.create({ data: { email, name } });
  await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  return (await findActiveActor({ userId: user.id }, db))!;
}

/** A workspace with two client companies, each with client users. */
async function studio(label = "") {
  const { id: workspaceId } = await db.workspace.create({
    data: { name: `Brightlane Studio ${label}` },
  });
  const admin = await person(workspaceId, "ADMIN", "Priya Sharma");
  const manager = await person(workspaceId, "MANAGER", "Arjun Mehta");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  const globex = await data.clients.create("Globex Foods");
  await data.clients.addManagers(acme.id, [manager.membershipId]);
  const anita = await person(workspaceId, "CLIENT", "Anita Rao", acme.id);
  const karan = await person(workspaceId, "CLIENT", "Karan Malhotra", acme.id);
  const gita = await person(workspaceId, "CLIENT", "Gita Rao", globex.id);
  return { workspaceId, admin, manager, acme, globex, anita, karan, gita };
}
type Studio = Awaited<ReturnType<typeof studio>>;

/** A pending invitation made directly, sent by `by`. */
async function invitationBy(
  s: Studio,
  by: Actor,
  clientId: string,
  email = address("pending"),
  daysLeft = 5,
) {
  return db.invitation.create({
    data: {
      workspaceId: s.workspaceId,
      email,
      role: "CLIENT",
      clientId,
      invitedById: by.membershipId,
      tokenHash: randomUUID(),
      expires: new Date(Date.now() + daysLeft * DAY),
    },
  });
}

const invitations = (workspaceId: string) =>
  db.invitation.findMany({ where: { workspaceId }, orderBy: { id: "asc" } });
const mailTo = (to: string) => db.outboundEmail.count({ where: { to } });
const SENT = (email: string) => ({ status: "sent", email });

describe("the people list", () => {
  it("shows active colleagues by name only, the viewer first, and nobody's address", async () => {
    const s = await studio();
    const zed = await person(s.workspaceId, "CLIENT", "zed Young", s.acme.id);
    await person(s.workspaceId, "CLIENT", null, s.acme.id);
    const off = await person(s.workspaceId, "CLIENT", "Dev Shah", s.acme.id);
    await db.membership.update({
      where: { id: off.membershipId },
      data: { deactivatedAt: new Date() },
    });
    const result = (await getPortalPeople(zed, db))!;
    expect(result.people.map(({ name, you }) => [name, you])).toEqual([
      ["zed Young", true],
      ["A colleague", false],
      ["Anita Rao", false],
      ["Karan Malhotra", false],
    ]);
    const json = JSON.stringify(result);
    for (const other of [s.anita, s.karan, off, s.admin, s.manager, s.gita]) {
      expect(json).not.toContain(other.email);
    }
    // Staff, the other company and the deactivated are not listed.
    expect(json).not.toMatch(/Priya|Arjun|Gita|Dev Shah/);
    expect(Object.keys(result.people[0]).sort()).toEqual([
      "joinedAt",
      "name",
      "you",
    ]);
  });

  it("lists only the invitations the viewer sent, expired ones included", async () => {
    const s = await studio();
    const mine = await invitationBy(s, s.anita, s.acme.id, address("mine"), 3);
    const stale = await invitationBy(s, s.anita, s.acme.id, address("stale"), -2);
    await invitationBy(s, s.karan, s.acme.id); // a colleague's
    await invitationBy(s, s.admin, s.acme.id); // staff's
    await invitationBy(s, s.gita, s.globex.id); // the other company's
    const { invitations: shown } = (await getPortalPeople(s.anita, db))!;
    expect(shown.map((i) => i.id).sort()).toEqual([mine.id, stale.id].sort());
    expect(shown.find((i) => i.id === stale.id)).toMatchObject({
      expired: true,
      email: stale.email,
    });
    expect(shown.find((i) => i.id === mine.id)).toMatchObject({ expired: false });
    expect(Object.keys(shown[0]).sort()).toEqual([
      "emailFailed",
      "expired",
      "expires",
      "id",
      "email",
    ].sort());
    // Karan sees none of Anita's.
    expect((await getPortalPeople(s.karan, db))!.invitations).toHaveLength(1);
  });

  it("is nothing for staff, a forged actor, a deactivated viewer or another workspace's view", async () => {
    const s = await studio();
    for (const actor of [
      s.admin,
      s.manager,
      { ...s.admin, clientId: s.acme.id },
      { ...s.anita, role: "ADMIN" as const },
      { ...s.anita, clientId: s.globex.id },
      { ...s.anita, workspaceId: (await studio("other")).workspaceId },
    ]) {
      expect(await getPortalPeople(actor, db)).toBeNull();
    }
    await db.membership.update({
      where: { id: s.anita.membershipId },
      data: { deactivatedAt: new Date() },
    });
    expect(await getPortalPeople(s.anita, db)).toBeNull();
  });
});

describe("inviting a colleague", () => {
  it("joins the same company as a client user, invited by the viewer", async () => {
    const s = await studio();
    const email = address("sana");
    expect(await invitePortalColleague(s.anita, { email }, db)).toEqual(SENT(email));
    const row = await db.invitation.findFirstOrThrow({ where: { email } });
    expect(row).toMatchObject({
      workspaceId: s.workspaceId,
      role: "CLIENT",
      clientId: s.acme.id,
      invitedById: s.anita.membershipId,
    });
    expect(row.expires.getTime()).toBeGreaterThan(Date.now() + 6 * DAY);
    expect(await mailTo(email)).toBe(1);
    // And it is in their list, not in a colleague's.
    expect(
      (await getPortalPeople(s.anita, db))!.invitations.map((i) => i.email),
    ).toEqual([email]);
    expect((await getPortalPeople(s.karan, db))!.invitations).toEqual([]);
  });

  it("refuses a forged company, role, workspace or inviter, and creates nothing", async () => {
    const s = await studio();
    const other = await studio("other");
    const before = [await invitations(s.workspaceId), await invitations(other.workspaceId)];
    const forged: Record<string, unknown>[] = [
      { clientId: s.globex.id },
      { clientId: s.acme.id }, // even one that names their own
      { clientId: other.acme.id },
      { companyId: s.globex.id },
      { role: "ADMIN" },
      { role: "MANAGER" },
      { role: "CLIENT" },
      { workspaceId: other.workspaceId },
      { invitedById: s.admin.membershipId },
      { clientId: s.globex.id, role: "ADMIN" },
      { __proto__: null, role: "ADMIN" },
    ];
    for (const extra of forged) {
      const email = address("forged");
      expect(
        await invitePortalColleague(s.anita, { email, ...extra }, db),
        JSON.stringify(extra),
      ).toEqual({ status: "denied" });
      expect(await db.invitation.count({ where: { email } })).toBe(0);
      expect(await mailTo(email)).toBe(0);
    }
    expect([await invitations(s.workspaceId), await invitations(other.workspaceId)]).toEqual(before);
  });

  it("refuses anyone who is not an active client user, and a malformed input", async () => {
    const s = await studio();
    const email = address("nobody");
    for (const actor of [
      s.admin,
      s.manager,
      { ...s.admin, clientId: s.acme.id },
      { ...s.anita, role: "MANAGER" as const },
      { ...s.anita, clientId: s.globex.id },
    ]) {
      expect(await invitePortalColleague(actor, { email }, db)).toEqual({
        status: "denied",
      });
    }
    expect(await db.invitation.count({ where: { email } })).toBe(0);
    await expect(invitePortalColleague(s.anita, { email: 7 }, db)).rejects.toThrow(
      TypeError,
    );
    await expect(invitePortalColleague(s.anita, null, db)).rejects.toThrow(TypeError);
    expect(await invitePortalColleague(s.anita, { email: "  " }, db)).toEqual({
      status: "invalid",
      error: "Enter an email address.",
    });
    expect(await invitePortalColleague(s.anita, { email: "nope" }, db)).toEqual({
      status: "invalid",
      error: "Enter a full email address, like name@company.com.",
    });
  });

  it("refuses an inviter who was deactivated after the request began", async () => {
    const s = await studio();
    const email = address("late");
    await db.membership.update({
      where: { id: s.anita.membershipId },
      data: { deactivatedAt: new Date() },
    });
    // `s.anita` is the actor as it was read before.
    expect(await invitePortalColleague(s.anita, { email }, db)).toEqual({
      status: "denied",
    });
    expect(await db.invitation.count({ where: { email } })).toBe(0);
    expect(await mailTo(email)).toBe(0);
  });

  it("refuses an inviter whose company or role changed meanwhile", async () => {
    const s = await studio();
    const email = address("moved");
    const moved = await person(s.workspaceId, "CLIENT", "Moved Person", s.acme.id);
    await db.membership.update({
      where: { id: moved.membershipId },
      data: { clientId: s.globex.id },
    });
    expect(await invitePortalColleague(moved, { email }, db)).toEqual({
      status: "denied",
    });
    expect(await db.invitation.count({ where: { email } })).toBe(0);
  });

  it("answers an address that is already here, or used elsewhere, like a real invitation", async () => {
    const s = await studio();
    const real = address("real");
    const realResult = await invitePortalColleague(s.anita, { email: real }, db);
    const before = await invitations(s.workspaceId);
    const colleagueInvite = await invitationBy(s, s.karan, s.acme.id);
    const globexInvite = await invitationBy(s, s.gita, s.globex.id);
    const off = await person(s.workspaceId, "CLIENT", "Dev Shah", s.acme.id);
    await db.membership.update({
      where: { id: off.membershipId },
      data: { deactivatedAt: new Date() },
    });
    const taken = [
      s.karan.email, // a colleague, already a member
      s.anita.email, // themselves
      off.email, // a deactivated colleague
      s.gita.email, // another company's user
      s.admin.email, // staff
      colleagueInvite.email, // a colleague's pending invitation
      globexInvite.email, // another company's pending invitation
    ];
    const count = (await invitations(s.workspaceId)).length;
    for (const email of taken) {
      const result = await invitePortalColleague(s.anita, { email }, db);
      expect(result, email).toEqual(SENT(email));
      // The same shape as a real one.
      expect(Object.keys(result).sort()).toEqual(Object.keys(realResult).sort());
    }
    // Nothing was created, and nobody's invitation changed hands.
    expect(await invitations(s.workspaceId)).toHaveLength(count);
    const after = await invitations(s.workspaceId);
    for (const row of before) {
      expect(after.find((r) => r.id === row.id)).toEqual(row);
    }
    expect(
      (await db.invitation.findUniqueOrThrow({ where: { id: colleagueInvite.id } }))
        .invitedById,
    ).toBe(s.karan.membershipId);
    expect(
      (await getPortalPeople(s.anita, db))!.invitations.map((i) => i.email),
    ).toEqual([real]);
  });

  it("does not reveal an account in another workspace: it looks like a real invitation, and only its owner is told", async () => {
    const s = await studio();
    const other = await studio("other");
    const result = await invitePortalColleague(
      s.anita,
      { email: other.anita.email },
      db,
    );
    expect(result).toEqual(SENT(other.anita.email));
    // The invitation exists, as for any address; the mailbox owner is told that
    // it cannot be used, with no link.
    const mail = await db.outboundEmail.findFirstOrThrow({
      where: { to: other.anita.email },
    });
    expect(mail.subject).toContain("could not be added");
    expect(mail.body).toContain("nothing has changed");
    expect(mail.body).not.toMatch(/https?:\/\//);
    // Nothing of theirs changed.
    const theirs = await db.membership.findUniqueOrThrow({
      where: { id: other.anita.membershipId },
    });
    expect(theirs).toMatchObject({
      workspaceId: other.workspaceId,
      clientId: other.acme.id,
    });
  });

  it("tells them about their own pending invitation, and does not duplicate it", async () => {
    const s = await studio();
    const email = address("twice");
    await invitePortalColleague(s.anita, { email }, db);
    const again = await invitePortalColleague(
      s.anita,
      { email: email.toUpperCase() },
      db,
    );
    expect(again).toMatchObject({ status: "invalid" });
    expect(await db.invitation.count({ where: { email } })).toBe(1);
  });
});

describe("resending and cancelling", () => {
  it("renews the viewer's own invitation: a new link, seven days, the old one gone", async () => {
    const s = await studio();
    const mine = await invitationBy(s, s.anita, s.acme.id, address("mine"), -1);
    await db.invitation.update({
      where: { id: mine.id },
      data: { emailFailed: true },
    });
    expect(await resendPortalInvitation(s.anita, mine.id, db)).toEqual(
      SENT(mine.email),
    );
    const row = await db.invitation.findUniqueOrThrow({ where: { id: mine.id } });
    expect(row.tokenHash).not.toBe(mine.tokenHash);
    expect(row.expires.getTime()).toBeGreaterThan(Date.now() + 6 * DAY);
    expect(row.emailFailed).toBe(false);
    expect(row.invitedById).toBe(s.anita.membershipId);
    expect(await mailTo(mine.email)).toBe(1);
  });

  it("cancels the viewer's own invitation", async () => {
    const s = await studio();
    const mine = await invitationBy(s, s.anita, s.acme.id);
    expect(await cancelPortalInvitation(s.anita, mine.id, db)).toEqual({
      status: "cancelled",
    });
    expect(await db.invitation.count({ where: { id: mine.id } })).toBe(0);
    // Again: it is gone, and says so.
    expect(await cancelPortalInvitation(s.anita, mine.id, db)).toEqual({
      status: "gone",
    });
    expect(await resendPortalInvitation(s.anita, mine.id, db)).toEqual({
      status: "gone",
    });
  });

  it("cannot touch a colleague's, staff's, another company's or another workspace's invitation", async () => {
    const s = await studio();
    const other = await studio("other");
    const targets = [
      await invitationBy(s, s.karan, s.acme.id), // a colleague's
      await invitationBy(s, s.admin, s.acme.id), // staff's, for their own company
      await invitationBy(s, s.gita, s.globex.id), // another company's
      await invitationBy(other, other.anita, other.acme.id), // another workspace's
    ];
    const before = await db.invitation.findMany({ orderBy: { id: "asc" } });
    const mails = await db.outboundEmail.count();
    for (const target of targets) {
      expect(await resendPortalInvitation(s.anita, target.id, db), target.id).toEqual({
        status: "gone",
      });
      expect(await cancelPortalInvitation(s.anita, target.id, db), target.id).toEqual({
        status: "gone",
      });
    }
    expect(await db.invitation.findMany({ orderBy: { id: "asc" } })).toEqual(before);
    expect(await db.outboundEmail.count()).toBe(mails);
  });

  it("treats a malformed id, and an accepted invitation, as gone", async () => {
    const s = await studio();
    const accepted = await invitationBy(s, s.anita, s.acme.id);
    await db.invitation.update({
      where: { id: accepted.id },
      data: { acceptedAt: new Date() },
    });
    for (const id of [undefined, null, "", 7, {}, ["x"], "not-an-id", accepted.id]) {
      for (const call of [resendPortalInvitation, cancelPortalInvitation]) {
        expect(await call(s.anita, id, db), String(id)).toEqual({ status: "gone" });
      }
    }
    expect(await db.invitation.count({ where: { id: accepted.id } })).toBe(1);
  });

  it("is refused for staff and for a deactivated viewer", async () => {
    const s = await studio();
    const mine = await invitationBy(s, s.anita, s.acme.id);
    for (const actor of [s.admin, s.manager, { ...s.admin, clientId: s.acme.id }]) {
      expect(await resendPortalInvitation(actor, mine.id, db)).toEqual({
        status: "denied",
      });
      expect(await cancelPortalInvitation(actor, mine.id, db)).toEqual({
        status: "denied",
      });
    }
    await db.membership.update({
      where: { id: s.anita.membershipId },
      data: { deactivatedAt: new Date() },
    });
    expect(await resendPortalInvitation(s.anita, mine.id, db)).toEqual({
      status: "denied",
    });
    expect(await cancelPortalInvitation(s.anita, mine.id, db)).toEqual({
      status: "denied",
    });
    expect(await db.invitation.count({ where: { id: mine.id } })).toBe(1);
  });
});
