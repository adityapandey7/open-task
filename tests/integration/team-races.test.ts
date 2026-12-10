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
import { redeemInviteLink } from "../../src/server/auth/invites";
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
