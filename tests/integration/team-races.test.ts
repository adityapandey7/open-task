// S11: accept and last-Admin races beyond those in team.test.ts.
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
  inviteClientUser,
  reactivateClientUser,
} from "../../src/server/auth/client-users";
import {
  inspectInviteLink,
  redeemInviteLink,
  resendPendingInvitations,
} from "../../src/server/auth/invites";
import {
  prepareSignUpEmail,
  redeemSignUpLink,
} from "../../src/server/auth/sign-up";
import {
  cancelInvitation,
  changeRole,
  deactivateMember,
  inviteMember,
  reactivateMember,
  resendInvitation,
} from "../../src/server/auth/team";
import { createDbClient } from "../../src/server/db";
import type { Actor } from "../../src/server/identity";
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
  // Whatever was logged holds codes only: no address, no token.
  for (const line of logged) {
    expect(line).not.toContain("@");
    expect(line).not.toMatch(/[0-9a-f]{64}/);
  }
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const address = () => `r-${randomUUID().slice(0, 8)}@example.test`;
const ROUNDS = 6;

async function member(
  role: Actor["role"] = "ADMIN",
  workspaceId?: string,
): Promise<Actor> {
  workspaceId ??= (await db.workspace.create({ data: { name: "W" } })).id;
  const user = await db.user.create({
    data: { email: address(), name: "Priya" },
  });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role },
  });
  return {
    userId: user.id,
    email: user.email,
    name: "Priya",
    membershipId: id,
    workspaceId,
    role,
    clientId: null,
  };
}

async function newestToken(to: string) {
  const mail = await db.outboundEmail.findFirstOrThrow({
    where: { to, body: { contains: "token=" } },
    orderBy: { createdAt: "desc" },
  });
  return new URL(mail.body.match(/^https?:\/\/\S+$/m)![0]).searchParams.get(
    "token",
  )!;
}

async function invite(admin: Actor, email = address()) {
  await inviteMember(admin, { email, role: "MEMBER" }, db);
  const { id } = await db.invitation.findFirstOrThrow({
    where: { email, workspaceId: admin.workspaceId },
  });
  return { email, id, token: await newestToken(email) };
}

const accept = (token: string) =>
  redeemInviteLink(token, "Rohan Das", undefined, db);
const memberships = (email: string) =>
  db.membership.count({ where: { user: { email } } });
const sessions = (email: string) =>
  db.session.count({ where: { user: { email } } });

describe("accepting while something else happens", () => {
  it("accept against cancel: one wins, and both are told the truth", async () => {
    const admin = await member();
    for (let round = 0; round < ROUNDS; round++) {
      const { email, id, token } = await invite(admin);
      const [joined, cancelled] = await Promise.all([
        accept(token),
        cancelInvitation(admin, id, db),
      ]);
      const count = await memberships(email);
      expect([joined.status, cancelled.status, count]).toEqual(
        count ? ["joined", "joined", 1] : ["expired", "cancelled", 0],
      );
      expect(await sessions(email)).toBe(count);
    }
  });

  it("accept against resend: never two ways in", async () => {
    const admin = await member();
    for (let round = 0; round < ROUNDS; round++) {
      const { email, id, token } = await invite(admin);
      const [joined, resent] = await Promise.all([
        accept(token),
        resendInvitation(admin, id, db),
      ]);
      const count = await memberships(email);
      expect([joined.status, resent.status, count]).toEqual(
        count ? ["joined", "joined", 1] : ["expired", "sent", 0],
      );
    }
  });

  it("accept against sign-up of the same address: one account", async () => {
    const admin = await member();
    for (let round = 0; round < ROUNDS; round++) {
      const { email, token } = await invite(admin);
      const businessName = `Own ${email}`;
      await (
        await prepareSignUpEmail({ email, name: "R", businessName }, db)
      )();
      const own = await newestToken(email);

      const [joined, created] = await Promise.all([
        accept(token),
        redeemSignUpLink(own, undefined, db),
      ]);

      const workspaces = await db.workspace.count({
        where: { name: businessName },
      });
      expect([joined.status, created.status, workspaces]).toEqual(
        workspaces
          ? ["has-account", "created", 1]
          : ["joined", "has-account", 0],
      );
      expect(await memberships(email)).toBe(1);
      expect(await sessions(email)).toBe(1);
    }
  });

  it("two workspaces' invitations at once: one membership", async () => {
    const [a, b] = [await member(), await member()];
    for (let round = 0; round < ROUNDS; round++) {
      const first = await invite(a);
      const second = await invite(b, first.email);
      const results = await Promise.all([
        accept(first.token),
        accept(second.token),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([
        "has-account",
        "joined",
      ]);
      expect(await memberships(first.email)).toBe(1);
    }
  });
});

/**
 * The same database, with `between` run once when `operation` on invitations is
 * next asked for: before the query goes out, so its moment does not vary.
 */
function interrupted(operation: string, between: () => Promise<unknown>) {
  let done = false;
  return db.$extends({
    query: {
      invitation: {
        async $allOperations({ operation: asked, args, query }) {
          if (asked === operation && !done) {
            done = true;
            await between();
          }
          return query(args);
        },
      },
    },
  }) as unknown as typeof db;
}

const invitationMails = (to: string) =>
  db.outboundEmail.findMany({
    where: { to, body: { contains: "token=" } },
    orderBy: { createdAt: "asc" },
  });

describe("inviting and signing in at the wrong moment (S104)", () => {
  it("inviting someone who accepts between the checks: one membership, no invitation", async () => {
    const admin = await member();
    const { email, token } = await invite(admin);
    // After the look for a member, before the look for an invitation.
    const at = interrupted("findFirst", () => accept(token));
    expect(await inviteMember(admin, { email, role: "GUEST" }, at)).toEqual({
      status: "invalid",
      error: "Rohan Das is already in this workspace.",
    });
    expect(await memberships(email)).toBe(1);
    expect(await db.invitation.count({ where: { email, acceptedAt: null } })).toBe(0);
    expect(await invitationMails(email)).toHaveLength(1);
  });

  it("the same for a client user, who keeps their company", async () => {
    const admin = await member();
    const { workspaceId } = admin;
    const { id: clientId } = await db.clientCompany.create({
      data: { workspaceId, name: "Acme" },
    });
    const email = address();
    await inviteClientUser(admin, { email, clientId }, db);
    const token = await newestToken(email);
    const at = interrupted("findFirst", () => accept(token));
    expect(await inviteClientUser(admin, { email, clientId }, at)).toEqual({
      status: "invalid",
      error: "Rohan Das is already a client user of Acme.",
    });
    expect(await memberships(email)).toBe(1);
    expect(await db.invitation.count({ where: { email, acceptedAt: null } })).toBe(0);
  });

  it.each([
    ["before it makes its link", "updateMany"],
    ["before it sends its link", "count"],
  ])("a sign-in request overtaken %s sends nothing; the other's link works", async (_label, operation) => {
    const admin = await member();
    const { email } = await invite(admin);
    const at = interrupted(operation, () => resendPendingInvitations(email, db));
    await resendPendingInvitations(email, at);

    // The first invitation, and one new link between the two requests.
    expect(await invitationMails(email)).toHaveLength(2);
    expect((await accept(await newestToken(email))).status).toBe("joined");
  });

  it("two sign-in requests at once always leave a link that works", async () => {
    const admin = await member();
    for (let round = 0; round < ROUNDS; round++) {
      const { email } = await invite(admin);
      await Promise.all([
        resendPendingInvitations(email, db),
        resendPendingInvitations(email, db),
      ]);
      const { tokenHash } = await db.invitation.findFirstOrThrow({ where: { email } });
      const states = await Promise.all(
        (await invitationMails(email)).map(async ({ body }) => {
          const link = new URL(body.match(/^https?:\/\/\S+$/m)![0]);
          return (await inspectInviteLink(link.searchParams.get("token"), db)).status;
        }),
      );
      expect(states.filter((state) => state === "valid"), tokenHash.slice(0, 4)).toHaveLength(1);
    }
  });
});

describe("someone deactivated or erased meanwhile (S104)", () => {
  it("a role change says they were deactivated, and changes nothing", async () => {
    const admin = await member();
    const neha = await member("MEMBER", admin.workspaceId);
    await deactivateMember(admin, neha.membershipId, db);
    expect(await changeRole(admin, neha.membershipId, "MANAGER", db)).toEqual({
      status: "deactivated",
    });
    const stored = await db.membership.findUniqueOrThrow({ where: { id: neha.membershipId } });
    expect(stored.role).toBe("MEMBER");
  });

  it("an erased person cannot be changed or let back in, on the team or at a client", async () => {
    const admin = await member();
    const { workspaceId } = admin;
    const erased = await member("ADMIN", workspaceId);
    const { id: clientId } = await db.clientCompany.create({
      data: { workspaceId, name: "Acme" },
    });
    const asha = await db.user.create({ data: { email: address(), name: "Asha" } });
    const { id: clientUser } = await db.membership.create({
      data: { workspaceId, userId: asha.id, role: "CLIENT", clientId },
    });
    const at = new Date("2026-12-01T00:00:00Z");
    await db.membership.updateMany({
      where: { id: { in: [erased.membershipId, clientUser] } },
      data: { deactivatedAt: at },
    });
    await db.user.updateMany({
      where: { id: { in: [erased.userId, asha.id] } },
      data: { erasedAt: at },
    });

    const gone = { status: "not-found" };
    expect(await reactivateMember(admin, erased.membershipId, db)).toEqual(gone);
    expect(await changeRole(admin, erased.membershipId, "MEMBER", db)).toEqual(gone);
    expect(await deactivateMember(admin, erased.membershipId, db)).toEqual(gone);
    expect(await reactivateClientUser(admin, clientId, clientUser, db)).toEqual({ status: "gone" });

    const stored = await db.membership.findMany({
      where: { id: { in: [erased.membershipId, clientUser] } },
    });
    expect(stored.map((row) => row.deactivatedAt)).toEqual([at, at]);
    // So the only Admin left still counts as the last one.
    expect(await deactivateMember(admin, admin.membershipId, db)).toEqual({
      status: "last-admin",
    });
  });
});

const activeAdmins = (workspaceId: string) =>
  db.membership.count({
    where: { workspaceId, role: "ADMIN", deactivatedAt: null },
  });

describe("the last Admin under heavier contention", () => {
  it("five Admins all stepping down at once leave one", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const first = await member();
      const admins = [first];
      for (let i = 1; i < 5; i++) {
        admins.push(await member("ADMIN", first.workspaceId));
      }
      const results = await Promise.allSettled(
        admins.map((admin, i) =>
          i % 2
            ? deactivateMember(admin, admin.membershipId, db)
            : changeRole(admin, admin.membershipId, "GUEST", db),
        ),
      );
      expect(results.filter((r) => r.status === "rejected")).toEqual([]);
      expect(await activeAdmins(first.workspaceId)).toBe(1);
    }
  });

  it("reactivating while Admins remove each other keeps one", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const a = await member();
      const b = await member("ADMIN", a.workspaceId);
      const c = await member("ADMIN", a.workspaceId);
      await deactivateMember(a, c.membershipId, db);

      await Promise.all([
        deactivateMember(a, b.membershipId, db),
        deactivateMember(b, a.membershipId, db),
        reactivateMember(a, c.membershipId, db),
        reactivateMember(b, c.membershipId, db),
        // A deactivated Admin cannot let themselves back in.
        reactivateMember(c, c.membershipId, db),
      ]);

      expect(await activeAdmins(a.workspaceId)).toBeGreaterThanOrEqual(1);
    }
  });

  it("a deactivated Admin cannot reactivate themselves", async () => {
    const a = await member();
    const b = await member("ADMIN", a.workspaceId);
    await deactivateMember(a, b.membershipId, db);

    expect(await reactivateMember(b, b.membershipId, db)).toEqual({
      status: "forbidden",
    });
    expect(await inviteMember(a, { email: b.email, role: "GUEST" }, db)).toEqual(
      expect.objectContaining({ status: "invalid" }),
    );
    expect(await activeAdmins(a.workspaceId)).toBe(1);
  });
});

describe("invitations of someone who loses the right to invite", () => {
  it.each([
    ["deactivated", (by: Actor, id: string) => deactivateMember(by, id, db)],
    ["demoted", (by: Actor, id: string) => changeRole(by, id, "MEMBER", db)],
  ])("stop working when the sender is %s", async (_label, remove) => {
    const keeper = await member();
    const leaver = await member("ADMIN", keeper.workspaceId);
    const theirs = await invite(leaver);
    const kept = await invite(keeper);

    await remove(keeper, leaver.membershipId);

    await accept(theirs.token);
    expect(
      await db.user.findUnique({ where: { email: theirs.email } }),
    ).toBeNull();
    expect(
      await db.invitation.findMany({
        where: { workspaceId: keeper.workspaceId },
        select: { id: true },
      }),
    ).toEqual([{ id: kept.id }]);
  });
});

describe("client assignments of a demoted Manager", () => {
  it("are removed, so a later promotion does not restore them", async () => {
    const admin = await member();
    const manager = await member("MANAGER", admin.workspaceId);
    const { workspaceId } = admin;
    const client = await db.clientCompany.create({
      data: { workspaceId, name: "Acme" },
    });
    await db.clientManager.create({
      data: {
        workspaceId,
        clientId: client.id,
        membershipId: manager.membershipId,
      },
    });

    await changeRole(admin, manager.membershipId, "MEMBER", db);
    await changeRole(admin, manager.membershipId, "MANAGER", db);

    expect(await db.clientManager.count({ where: { workspaceId } })).toBe(0);
  });
});
