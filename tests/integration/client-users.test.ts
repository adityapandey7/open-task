// S30: inviting client users into one client company, their sign-in, and
// deactivating and reactivating them.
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
import {
  cancelClientInvitation,
  deactivateClientUser,
  inviteClientUser,
  listClientUsers,
  reactivateClientUser,
  resendClientInvitation,
} from "../../src/server/auth/client-users";
import {
  inspectInviteLink,
  redeemInviteLink,
} from "../../src/server/auth/invites";
import { prepareSignInLink } from "../../src/server/auth/links";
import { listTeam, resendInvitation } from "../../src/server/auth/team";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import {
  findActiveActor,
  hasActiveMembership,
  type Actor,
} from "../../src/server/identity";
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

const ORIGIN = "http://app.example.test";
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "s".repeat(40));
  vi.stubEnv("AUTH_URL", ORIGIN);
  vi.stubEnv("EMAIL_PROVIDER", "fake");
  for (const method of ["error", "warn", "log"] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const address = (label = "anita") =>
  `${label}-${randomUUID().slice(0, 8)}@acmeretail.example`;

type Role = Actor["role"];

async function person(
  workspaceId: string,
  role: Role,
  name: string,
  clientId: string | null = null,
): Promise<Actor> {
  const user = await db.user.create({
    data: { email: address(name.split(" ")[0].toLowerCase()), name },
  });
  await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  return (await findActiveActor({ userId: user.id }, db))!;
}

/** A workspace: an Admin, two Managers (one assigned to Acme), a Member, a Guest. */
async function studio() {
  const { id: workspaceId } = await db.workspace.create({
    data: { name: "Brightlane Studio" },
  });
  const admin = await person(workspaceId, "ADMIN", "Priya Sharma");
  const arjun = await person(workspaceId, "MANAGER", "Arjun Mehta");
  const rahul = await person(workspaceId, "MANAGER", "Rahul Verma");
  const neha = await person(workspaceId, "MEMBER", "Neha Iyer");
  const farah = await person(workspaceId, "GUEST", "Farah Khan");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  const globex = await data.clients.create("Globex Foods");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  await data.clients.addManagers(globex.id, [rahul.membershipId]);
  return { workspaceId, admin, arjun, rahul, neha, farah, acme, globex };
}
type Studio = Awaited<ReturnType<typeof studio>>;

const emails = (to: string) =>
  db.outboundEmail.findMany({ where: { to }, orderBy: { createdAt: "asc" } });
const invitationsFor = (email: string) =>
  db.invitation.findMany({ where: { email } });

async function newestToken(email: string) {
  const mail = (await emails(email)).at(-1)!;
  const link = new URL(mail.body.match(/^https?:\/\/\S+$/m)![0]);
  return link.searchParams.get("token")!;
}

const SENT = (email: string) => ({ status: "sent", email });

/** Invites and accepts: a client user of `clientId`, signed in. */
async function clientUser(
  s: Studio,
  clientId = s.acme.id,
  name = "Anita Rao",
): Promise<Actor> {
  const email = address(name.split(" ")[0].toLowerCase());
  expect(await inviteClientUser(s.admin, { email, clientId }, db)).toEqual(
    SENT(email),
  );
  const token = await newestToken(email);
  expect(
    (await redeemInviteLink(token, name, "sess-" + randomUUID(), db)).status,
  ).toBe("joined");
  return (await findActiveActor({ email }, db))!;
}

describe("inviting a client user", () => {
  it("binds the new user to exactly that client company", async () => {
    const s = await studio();
    const email = address("priya.n");
    expect(
      await inviteClientUser(s.admin, { email, clientId: s.acme.id }, db),
    ).toEqual(SENT(email));

    const [row] = await invitationsFor(email);
    expect(row).toMatchObject({
      role: "CLIENT",
      clientId: s.acme.id,
      workspaceId: s.workspaceId,
      invitedById: s.admin.membershipId,
      acceptedAt: null,
    });
    expect(row.expires.getTime() - Date.now()).toBeGreaterThan(6.9 * DAY);

    const token = await newestToken(email);
    expect(await inspectInviteLink(token, db)).toEqual({
      status: "valid",
      email,
      role: "CLIENT",
      clientName: "Acme Retail",
      businessName: "Brightlane Studio",
      inviterName: "Priya Sharma",
    });

    expect((await redeemInviteLink(token, " Priya Nair ", undefined, db)).status)
      .toBe("joined");
    const member = await findActiveActor({ email }, db);
    expect(member).toMatchObject({
      role: "CLIENT",
      clientId: s.acme.id,
      workspaceId: s.workspaceId,
      name: "Priya Nair",
    });
    expect(await db.session.count({ where: { userId: member!.userId } })).toBe(1);
    // The link is used up.
    expect(await inspectInviteLink(token, db)).toEqual({
      status: "used",
      client: true,
    });
  });

  it("words the email for a client of the company, with the staff name only", async () => {
    const s = await studio();
    const email = address("priya.n");
    await inviteClientUser(s.admin, { email, clientId: s.acme.id }, db);
    const [mail] = await emails(email);
    const token = await newestToken(email);
    expect(mail.subject).toBe(
      "Priya Sharma invited you to Brightlane Studio as a client of Acme Retail",
    );
    expect(mail.body.split("\n\n")).toEqual([
      "Priya Sharma invited you to Brightlane Studio as a client of Acme Retail.",
      "You will see only the work Brightlane Studio shares with you.",
      "Open this link to join:",
      `${ORIGIN}/invite?token=${token}`,
      "The link works once and expires in 7 days.",
      "Not expecting this? You can ignore this email.",
      `How your data is used: ${ORIGIN}/privacy`,
    ]);
    expect(mail.body).not.toContain(s.admin.email);
  });

  it("is allowed to an Admin and to the Manager of that client only", async () => {
    const s = await studio();
    const allowed = [s.admin, s.arjun];
    for (const actor of allowed) {
      const email = address();
      expect(
        await inviteClientUser(actor, { email, clientId: s.acme.id }, db),
      ).toEqual(SENT(email));
      expect(await invitationsFor(email)).toHaveLength(1);
    }
    // A Manager of another client, a Member and a Guest: nothing is created.
    for (const actor of [s.rahul, s.neha, s.farah]) {
      const email = address();
      expect(
        await inviteClientUser(actor, { email, clientId: s.acme.id }, db),
      ).toEqual({ status: "denied" });
      expect(await invitationsFor(email)).toEqual([]);
      expect(await emails(email)).toEqual([]);
    }
  });

  it("refuses another workspace's client, an unknown id and a forged one", async () => {
    const s = await studio();
    const other = await studio();
    for (const clientId of [
      other.acme.id,
      randomUUID(),
      "",
      null,
      undefined,
      { id: s.acme.id },
      "a\0b",
    ]) {
      const email = address();
      expect(await inviteClientUser(s.admin, { email, clientId }, db)).toEqual({
        status: "denied",
      });
      expect(await invitationsFor(email)).toEqual([]);
    }
  });

  it("puts a client user's invitation in their own company, whatever they ask", async () => {
    const s = await studio();
    const anita = await clientUser(s);
    const email = address("karan");
    expect(
      await inviteClientUser(anita, { email, clientId: s.globex.id }, db),
    ).toEqual(SENT(email));
    const [row] = await invitationsFor(email);
    expect(row.clientId).toBe(s.acme.id);
    expect(row.invitedById).toBe(anita.membershipId);
  });

  it("gives two users of one company the same company", async () => {
    const s = await studio();
    const anita = await clientUser(s, s.acme.id, "Anita Rao");
    const karan = await clientUser(s, s.acme.id, "Karan Malhotra");
    expect(anita.clientId).toBe(s.acme.id);
    expect(karan.clientId).toBe(s.acme.id);
    expect(anita.membershipId).not.toBe(karan.membershipId);
    const users = await forWorkspace(s.admin, db).members.clientUsers(s.acme.id);
    expect(users.map((user) => user.name)).toEqual([
      "Anita Rao",
      "Karan Malhotra",
    ]);
    expect(
      await forWorkspace(s.admin, db).members.clientUsers(s.globex.id),
    ).toEqual([]);
  });

  it("checks the address", async () => {
    const s = await studio();
    expect(
      await inviteClientUser(s.admin, { email: "  ", clientId: s.acme.id }, db),
    ).toEqual({ status: "invalid", error: "Enter an email address." });
    expect(
      await inviteClientUser(s.admin, { email: "nope", clientId: s.acme.id }, db),
    ).toEqual({
      status: "invalid",
      error: "Enter a full email address, like name@company.com.",
    });
    await expect(
      inviteClientUser(s.admin, { email: 7, clientId: s.acme.id }, db),
    ).rejects.toThrow(TypeError);
  });

  it("says so for someone of this company, listed or deactivated, or already invited", async () => {
    const s = await studio();
    const anita = await clientUser(s);
    expect(
      await inviteClientUser(s.admin, { email: anita.email, clientId: s.acme.id }, db),
    ).toEqual({
      status: "invalid",
      error: "Anita Rao is already a client user of Acme Retail.",
    });
    await deactivateClientUser(s.admin, s.acme.id, anita.membershipId, db);
    expect(
      await inviteClientUser(s.admin, { email: anita.email, clientId: s.acme.id }, db),
    ).toEqual({
      status: "invalid",
      error: "Anita Rao is deactivated. Use Reactivate in the Client users list.",
    });

    const pending = address("sana");
    await inviteClientUser(s.admin, { email: pending, clientId: s.acme.id }, db);
    const again = await inviteClientUser(
      s.admin,
      { email: pending.toUpperCase(), clientId: s.acme.id },
      db,
    );
    expect(again).toEqual({
      status: "invalid",
      error:
        "This address already has an invitation. Use Resend in the Client users list.",
    });
    expect(await invitationsFor(pending)).toHaveLength(1);
  });

  it("looks like any success for an address used elsewhere, and tells only its mailbox", async () => {
    const s = await studio();
    const anita = await clientUser(s, s.globex.id, "Anita Rao");
    const normal = address();
    const normalResult = await inviteClientUser(
      s.arjun,
      { email: normal, clientId: s.acme.id },
      db,
    );
    expect(normalResult).toEqual(SENT(normal));

    // Staff of this workspace, a client of another company, and someone who has
    // an account in another workspace.
    const elsewhere = await studio();
    const stranger = await person(elsewhere.workspaceId, "MEMBER", "Stranger");
    for (const used of [s.neha, s.rahul, anita, s.admin, stranger]) {
      const result = await inviteClientUser(
        s.arjun,
        { email: used.email, clientId: s.acme.id },
        db,
      );
      expect(result).toEqual(SENT(used.email));
      const mails = await emails(used.email);
      expect(mails.at(-1)!.subject).toBe(
        "You could not be added to another Open Task workspace",
      );
      expect(mails.at(-1)!.body).not.toContain("token=");
    }
    // Nothing new is created for those of this workspace.
    for (const used of [s.neha, s.rahul, anita, s.admin]) {
      const pending = (await invitationsFor(used.email)).filter(
        (invitation) => invitation.acceptedAt === null,
      );
      expect(pending).toEqual([]);
    }
    // Their companies and roles are untouched.
    expect((await findActiveActor({ email: anita.email }, db))!.clientId).toBe(
      s.globex.id,
    );
    expect((await findActiveActor({ email: s.neha.email }, db))!.role).toBe(
      "MEMBER",
    );
    // A deactivated client stays blocked for other companies.
    await deactivateClientUser(s.admin, s.globex.id, anita.membershipId, db);
    expect(
      await inviteClientUser(
        s.arjun,
        { email: anita.email, clientId: s.acme.id },
        db,
      ),
    ).toEqual(SENT(anita.email));
    expect(
      (await invitationsFor(anita.email)).filter((i) => i.acceptedAt === null),
    ).toEqual([]);
  });

  it("says nothing about someone else's pending invitation", async () => {
    const s = await studio();
    const email = address("shared");
    await inviteClientUser(s.admin, { email, clientId: s.globex.id }, db);
    expect(await emails(email)).toHaveLength(1);
    expect(
      await inviteClientUser(s.arjun, { email, clientId: s.acme.id }, db),
    ).toEqual(SENT(email));
    // Still the one, for Globex; nothing new was sent.
    expect(await emails(email)).toHaveLength(1);
    const [row] = await invitationsFor(email);
    expect(row.clientId).toBe(s.globex.id);
  });

  it("is kept off the People page", async () => {
    const s = await studio();
    const email = address("hidden");
    await inviteClientUser(s.admin, { email, clientId: s.acme.id }, db);
    const anita = await clientUser(s);
    const team = await listTeam(s.admin, db);
    expect(team!.invitations.map((i) => i.email)).not.toContain(email);
    expect(team!.people.map((p) => p.email)).not.toContain(anita.email);
    // Nor can People's own Resend be used on it.
    const [row] = await invitationsFor(email);
    expect(await resendInvitation(s.admin, row.id, db)).toEqual({
      status: "gone",
    });
    expect(await emails(email)).toHaveLength(1);
  });
});

describe("the database", () => {
  it("refuses a client user without a company, and a company for anyone else", async () => {
    const s = await studio();
    const user = async () =>
      (await db.user.create({ data: { email: address("x") } })).id;
    const data = (userId: string, role: Role, clientId: string | null) => ({
      data: { workspaceId: s.workspaceId, userId, role, clientId },
    });
    await expect(
      db.membership.create(data(await user(), "CLIENT", null)),
    ).rejects.toThrow();
    for (const role of ["ADMIN", "MANAGER", "MEMBER", "GUEST"] as const) {
      await expect(
        db.membership.create(data(await user(), role, s.acme.id)),
      ).rejects.toThrow();
    }
    // A company of another workspace is no company of this one.
    const other = await studio();
    await expect(
      db.membership.create(data(await user(), "CLIENT", other.acme.id)),
    ).rejects.toThrow();
    // A real combination works, and cannot be turned into a bad one.
    const ok = await db.membership.create(data(await user(), "CLIENT", s.acme.id));
    await expect(
      db.membership.update({ where: { id: ok.id }, data: { clientId: null } }),
    ).rejects.toThrow();
    await expect(
      db.membership.update({ where: { id: ok.id }, data: { role: "MEMBER" } }),
    ).rejects.toThrow();
  });

  it("refuses a client invitation without a company, and a company on any other", async () => {
    const s = await studio();
    const base = {
      workspaceId: s.workspaceId,
      invitedById: s.admin.membershipId,
      expires: new Date(Date.now() + DAY),
    };
    const invitation = (role: Role, clientId: string | null) => ({
      data: {
        ...base,
        email: address("i"),
        tokenHash: randomUUID(),
        role,
        clientId,
      },
    });
    await expect(
      db.invitation.create(invitation("CLIENT", null)),
    ).rejects.toThrow();
    await expect(
      db.invitation.create(invitation("MEMBER", s.acme.id)),
    ).rejects.toThrow();
    // Admin invitations stay refused.
    await expect(
      db.invitation.create(invitation("ADMIN", null)),
    ).rejects.toThrow();
    const other = await studio();
    await expect(
      db.invitation.create(invitation("CLIENT", other.acme.id)),
    ).rejects.toThrow();
    await expect(
      db.invitation.create(invitation("CLIENT", s.acme.id)),
    ).resolves.toMatchObject({ role: "CLIENT", clientId: s.acme.id });
  });
});

describe("the list of client users", () => {
  it("shows active, invited, expired and deactivated people, in that order", async () => {
    const s = await studio();
    const anita = await clientUser(s, s.acme.id, "Anita Rao");
    const dev = await clientUser(s, s.acme.id, "Dev Shah");
    const karan = await clientUser(s, s.acme.id, "Karan Malhotra");
    await deactivateClientUser(s.admin, s.acme.id, dev.membershipId, db);
    const fresh = address("sana");
    await inviteClientUser(s.admin, { email: fresh, clientId: s.acme.id }, db);
    const stale = address("mohit");
    await inviteClientUser(s.admin, { email: stale, clientId: s.acme.id }, db);
    await db.invitation.updateMany({
      where: { email: stale },
      data: { expires: new Date(Date.now() - DAY) },
    });
    // Another company's people are not in it.
    await clientUser(s, s.globex.id, "Gita Rao");

    for (const viewer of [s.admin, s.arjun]) {
      const rows = (await listClientUsers(viewer, s.acme.id, db))!;
      expect(rows.map((row) => row.kind)).toEqual([
        "active",
        "active",
        "invited",
        "invited",
        "deactivated",
      ]);
      expect(rows.flatMap((row) => ("name" in row ? [row.name] : []))).toEqual([
        "Anita Rao",
        "Karan Malhotra",
        "Dev Shah",
      ]);
      const invited = rows.filter((row) => row.kind === "invited");
      expect(invited.map((row) => row.email).sort()).toEqual([fresh, stale].sort());
      const byEmail = Object.fromEntries(invited.map((row) => [row.email, row]));
      expect(byEmail[fresh]).toMatchObject({ expired: false, emailFailed: false });
      expect(byEmail[stale]).toMatchObject({ expired: true });
      // The day it was sent follows from the expiry.
      const sent = (byEmail[fresh] as { invitedAt: Date }).invitedAt;
      expect(Math.abs(sent.getTime() - Date.now())).toBeLessThan(60_000);
    }
    expect(anita.clientId).toBe(karan.clientId);
  });

  it("is for the Admin and that client's Manager only", async () => {
    const s = await studio();
    for (const viewer of [s.rahul, s.neha, s.farah]) {
      expect(await listClientUsers(viewer, s.acme.id, db)).toBeNull();
    }
    expect(await listClientUsers(s.admin, randomUUID(), db)).toBeNull();
    const other = await studio();
    expect(await listClientUsers(s.admin, other.acme.id, db)).toBeNull();
    const anita = await clientUser(s);
    expect(await listClientUsers(anita, s.acme.id, db)).toBeNull();
  });
});

describe("resending and cancelling an invitation", () => {
  it("sends a new link, and the old one stops working", async () => {
    const s = await studio();
    const email = address("sana");
    await inviteClientUser(s.admin, { email, clientId: s.acme.id }, db);
    const first = await newestToken(email);
    const [row] = await invitationsFor(email);
    expect(await resendClientInvitation(s.arjun, s.acme.id, row.id, db)).toEqual(
      SENT(email),
    );
    const second = await newestToken(email);
    expect(second).not.toBe(first);
    expect((await inspectInviteLink(first, db)).status).toBe("expired");
    expect((await inspectInviteLink(second, db)).status).toBe("valid");
    // Still worded for the company.
    expect((await emails(email)).at(-1)!.subject).toContain("as a client of Acme Retail");
  });

  it("cancels, and nobody else may do either", async () => {
    const s = await studio();
    const email = address("sana");
    await inviteClientUser(s.admin, { email, clientId: s.acme.id }, db);
    const [row] = await invitationsFor(email);
    for (const actor of [s.rahul, s.neha, s.farah]) {
      expect(
        await resendClientInvitation(actor, s.acme.id, row.id, db),
      ).toEqual({ status: "denied" });
      expect(
        await cancelClientInvitation(actor, s.acme.id, row.id, db),
      ).toEqual({ status: "denied" });
    }
    expect(await invitationsFor(email)).toHaveLength(1);
    expect(await emails(email)).toHaveLength(1);

    // An invitation is only reachable through its own company.
    expect(
      await resendClientInvitation(s.admin, s.globex.id, row.id, db),
    ).toEqual({ status: "gone" });
    expect(
      await cancelClientInvitation(s.admin, s.globex.id, row.id, db),
    ).toEqual({ status: "cancelled" });
    expect(await invitationsFor(email)).toHaveLength(1);

    expect(
      await cancelClientInvitation(s.arjun, s.acme.id, row.id, db),
    ).toEqual({ status: "cancelled" });
    expect(await invitationsFor(email)).toEqual([]);
    // Cancelling it again is no mistake.
    expect(
      await cancelClientInvitation(s.arjun, s.acme.id, row.id, db),
    ).toEqual({ status: "cancelled" });
  });

  it("says who joined when the invitation has been used", async () => {
    const s = await studio();
    const email = address("sana");
    await inviteClientUser(s.admin, { email, clientId: s.acme.id }, db);
    const [row] = await invitationsFor(email);
    const token = await newestToken(email);
    await redeemInviteLink(token, "Sana Khan", undefined, db);
    expect(await resendClientInvitation(s.admin, s.acme.id, row.id, db)).toEqual({
      status: "joined",
      name: "Sana",
    });
    expect(await cancelClientInvitation(s.admin, s.acme.id, row.id, db)).toEqual({
      status: "joined",
      name: "Sana",
    });
  });
});

describe("deactivating and reactivating a client user", () => {
  const session = async (actor: Actor) => {
    await db.session.create({
      data: {
        sessionToken: randomUUID(),
        userId: actor.userId,
        expires: new Date(Date.now() + DAY),
      },
    });
  };
  const sessions = (actor: Actor) =>
    db.session.count({ where: { userId: actor.userId } });

  it("stops access at once, everywhere, and brings it back at once", async () => {
    const s = await studio();
    const anita = await clientUser(s);
    const karan = await clientUser(s, s.acme.id, "Karan Malhotra");
    await session(anita);
    await session(anita);
    expect(await sessions(anita)).toBe(3);
    // A sign-in link issued before is no use afterwards either.
    await (await prepareSignInLink(anita.email, db))();
    expect(
      await db.verificationToken.count({ where: { identifier: anita.email } }),
    ).toBeGreaterThan(0);
    const before = (await emails(anita.email)).length;

    expect(
      await deactivateClientUser(s.arjun, s.acme.id, anita.membershipId, db),
    ).toEqual({ status: "ok", name: "Anita Rao", email: anita.email });
    expect(await findActiveActor({ userId: anita.userId }, db)).toBeNull();
    expect(await hasActiveMembership(anita.email, db)).toBe(false);
    expect(await sessions(anita)).toBe(0);
    expect(
      await db.verificationToken.count({ where: { identifier: anita.email } }),
    ).toBe(0);
    // Asking to sign in finds nothing to send.
    await (await prepareSignInLink(anita.email, db))();
    expect((await emails(anita.email)).length).toBe(before);
    // Their colleague is untouched.
    expect(await findActiveActor({ userId: karan.userId }, db)).not.toBeNull();
    expect(await sessions(karan)).toBe(1);
    // The history stays.
    expect(
      await db.membership.count({ where: { id: anita.membershipId } }),
    ).toBe(1);

    expect(
      await reactivateClientUser(s.admin, s.acme.id, anita.membershipId, db),
    ).toEqual({ status: "ok", name: "Anita Rao", email: anita.email });
    expect(await findActiveActor({ userId: anita.userId }, db)).toMatchObject({
      role: "CLIENT",
      clientId: s.acme.id,
    });
    expect(await hasActiveMembership(anita.email, db)).toBe(true);
    // No email, and no old session comes back.
    expect((await emails(anita.email)).length).toBe(before);
    expect(await sessions(anita)).toBe(0);
  });

  it("is for the Admin and that client's Manager only, and changes nothing otherwise", async () => {
    const s = await studio();
    const anita = await clientUser(s);
    await session(anita);
    const other = await studio();
    const denied = [
      s.rahul,
      s.neha,
      s.farah,
      anita,
      // Another workspace's Admin, claiming this workspace.
      { ...other.admin, workspaceId: s.workspaceId },
    ];
    for (const actor of denied) {
      expect(
        await deactivateClientUser(actor, s.acme.id, anita.membershipId, db),
      ).toEqual({ status: "denied" });
    }
    expect(await findActiveActor({ userId: anita.userId }, db)).not.toBeNull();
    expect(await sessions(anita)).toBe(2);

    await deactivateClientUser(s.admin, s.acme.id, anita.membershipId, db);
    for (const actor of denied) {
      expect(
        await reactivateClientUser(actor, s.acme.id, anita.membershipId, db),
      ).toEqual({ status: "denied" });
    }
    expect(await findActiveActor({ userId: anita.userId }, db)).toBeNull();
  });

  it("reaches only the client users of that company", async () => {
    const s = await studio();
    const anita = await clientUser(s);
    const gita = await clientUser(s, s.globex.id, "Gita Rao");
    // Not through another company, not a staff member, not an unknown id.
    for (const [clientId, id] of [
      [s.globex.id, anita.membershipId],
      [s.acme.id, s.neha.membershipId],
      [s.acme.id, s.arjun.membershipId],
      [s.acme.id, randomUUID()],
      [s.acme.id, ""],
      [s.acme.id, null],
      [randomUUID(), anita.membershipId],
    ] as const) {
      expect(
        await deactivateClientUser(s.admin, clientId, id, db),
      ).toEqual(
        // Arjun is a Manager of Acme only; as a target he is simply not a client user.
        { status: "gone" },
      );
    }
    expect(await findActiveActor({ userId: anita.userId }, db)).not.toBeNull();
    expect(await findActiveActor({ userId: gita.userId }, db)).not.toBeNull();
    expect((await findActiveActor({ userId: s.neha.userId }, db))!.role).toBe(
      "MEMBER",
    );
    // A Manager of Globex only cannot reach Acme's people through Globex.
    expect(
      await deactivateClientUser(s.rahul, s.globex.id, anita.membershipId, db),
    ).toEqual({ status: "gone" });
  });

  it("repeats without harm", async () => {
    const s = await studio();
    const anita = await clientUser(s);
    for (let i = 0; i < 2; i++) {
      expect(
        (await deactivateClientUser(s.admin, s.acme.id, anita.membershipId, db))
          .status,
      ).toBe("ok");
    }
    for (let i = 0; i < 2; i++) {
      expect(
        (await reactivateClientUser(s.admin, s.acme.id, anita.membershipId, db))
          .status,
      ).toBe("ok");
    }
    expect(await findActiveActor({ userId: anita.userId }, db)).not.toBeNull();
  });

  it("ends the pending invitations they sent", async () => {
    const s = await studio();
    const anita = await clientUser(s);
    const email = address("colleague");
    await inviteClientUser(anita, { email, clientId: s.acme.id }, db);
    expect(await invitationsFor(email)).toHaveLength(1);
    await deactivateClientUser(s.admin, s.acme.id, anita.membershipId, db);
    expect(await invitationsFor(email)).toEqual([]);
  });

  it("leaves a client user's role to nobody on the People page", async () => {
    const s = await studio();
    const anita = await clientUser(s);
    const { deactivateMember } = await import("../../src/server/auth/team");
    expect(await deactivateMember(s.admin, anita.membershipId, db)).toEqual({
      status: "not-found",
    });
    expect(await findActiveActor({ userId: anita.userId }, db)).not.toBeNull();
  });
});
