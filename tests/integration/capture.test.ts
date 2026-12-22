// E10 S80: forwarding addresses and allowed senders against a real database.
// Admin only (checked on every call and against the database), a token is
// unique and random, rotating makes the old token unknown at once, a sender is
// stored lowercased and once, and nothing reaches into the other workspace.
// Assertions are on rows these tests created, in their own workspaces.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { isCaptureToken } from "../../src/lib/capture";
import { createDbClient } from "../../src/server/db";
import { findCaptureAddress } from "../../src/server/identity";
import type { WorkActor } from "../../src/server/work/actor";
import {
  addSender,
  getCaptureSettings,
  removeSender,
  rotateAddress,
  setAddressActive,
} from "../../src/server/work/capture";
import { companyFor } from "../support/client-user";
import { seedTwoWorkspaces } from "../support/isolation";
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
const NOW = new Date("2026-12-20T10:00:00Z");
const DOMAIN = "in.example.test";

async function person(
  workspaceId: string,
  role: WorkActor["role"],
): Promise<WorkActor & { userId: string }> {
  const user = await db.user.create({
    data: { email: `${hex()}@example.test`, name: `P ${role} ${hex()}` },
  });
  const { id } = await db.membership.create({
    data: {
      workspaceId,
      userId: user.id,
      role,
      clientId: await companyFor(db, workspaceId, role),
    },
  });
  return {
    workspaceId,
    membershipId: id,
    role,
    userId: user.id,
    ...(role === "CLIENT"
      ? {
          clientId: (
            await db.membership.findUniqueOrThrow({ where: { id } })
          ).clientId,
        }
      : {}),
  };
}

async function world() {
  const { a, b } = await seedTwoWorkspaces(db);
  const admin: WorkActor = {
    workspaceId: a.workspaceId,
    membershipId: a.membershipId,
    role: "ADMIN",
  };
  const other: WorkActor = {
    workspaceId: b.workspaceId,
    membershipId: b.membershipId,
    role: "ADMIN",
  };
  const client = await db.clientCompany.create({
    data: { workspaceId: a.workspaceId, name: `Northwind ${hex()}` },
  });
  const project = await db.project.create({
    data: { workspaceId: a.workspaceId, clientId: client.id, name: `Site ${hex()}` },
  });
  const otherClient = await db.clientCompany.create({
    data: { workspaceId: b.workspaceId, name: `Other ${hex()}` },
  });
  const otherProject = await db.project.create({
    data: {
      workspaceId: b.workspaceId,
      clientId: otherClient.id,
      name: `Other site ${hex()}`,
    },
  });
  return { admin, other, client, project, otherClient, otherProject };
}

const read = async (actor: WorkActor) => {
  const result = await getCaptureSettings(actor, NOW, db, DOMAIN);
  if (result.status !== "ok") throw new Error("denied");
  return result.settings;
};

const counts = async (workspaceId: string) => ({
  addresses: await db.captureAddress.count({ where: { workspaceId } }),
  senders: await db.allowedSender.count({ where: { workspaceId } }),
});

describe("the workspace address", () => {
  it("is made once on first read, with a 128-bit base32 token on the configured domain", async () => {
    const { admin } = await world();
    const first = await read(admin);
    expect(first.workspace.email).toMatch(
      /^capture\+[a-z2-7]{26}@in\.example\.test$/,
    );
    expect(first.workspace.active).toBe(true);
    const again = await read(admin);
    expect(again.workspace).toEqual(first.workspace);
    const rows = await db.captureAddress.findMany({
      where: { workspaceId: admin.workspaceId },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].projectId).toBeNull();
    expect(isCaptureToken(rows[0].token)).toBe(true);
  });

  it("stays one row when several reads race", async () => {
    const { admin } = await world();
    const reads = await Promise.all(Array.from({ length: 6 }, () => read(admin)));
    expect(new Set(reads.map((r) => r.workspace.email)).size).toBe(1);
    expect(await db.captureAddress.count({ where: { workspaceId: admin.workspaceId } })).toBe(1);
  });

  it("is refused by the database when a second one is stored by hand", async () => {
    const { admin } = await world();
    await read(admin);
    await expect(
      db.captureAddress.create({
        data: { workspaceId: admin.workspaceId, token: randomBytes(13).toString("hex") },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("gives every workspace and project its own token", async () => {
    const { admin, other, project, otherProject } = await world();
    const a = await read(admin);
    const b = await read(other);
    expect(a.workspace.email).not.toBe(b.workspace.email);
    const on = await setAddressActive(admin, { projectId: project.id }, true, db, DOMAIN);
    const onOther = await setAddressActive(other, { projectId: otherProject.id }, true, db, DOMAIN);
    expect(on.status === "ok" && onOther.status === "ok").toBe(true);
    const emails = [
      a.workspace.email,
      b.workspace.email,
      on.status === "ok" ? on.address.email : "",
      onOther.status === "ok" ? onOther.address.email : "",
    ];
    expect(new Set(emails).size).toBe(4);
  });

  it("is refused to the database when two rows share a token", async () => {
    const { admin, project } = await world();
    const { workspace } = await read(admin);
    const token = workspace.email.slice("capture+".length, -`@${DOMAIN}`.length);
    await expect(
      db.captureAddress.create({
        data: { workspaceId: admin.workspaceId, projectId: project.id, token },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });
});

describe("project addresses", () => {
  it("are off until the switch makes one, then on, and off keeps the token", async () => {
    const { admin, project } = await world();
    const first = await read(admin);
    expect(first.projects).toEqual([
      expect.objectContaining({ projectId: project.id, address: null }),
    ]);
    expect(await db.captureAddress.count({ where: { projectId: project.id } })).toBe(0);

    const on = await setAddressActive(admin, { projectId: project.id }, true, db, DOMAIN);
    expect(on).toMatchObject({ status: "ok", address: { active: true } });
    const email = on.status === "ok" ? on.address.email : "";

    const off = await setAddressActive(admin, { projectId: project.id }, false, db, DOMAIN);
    expect(off).toMatchObject({ status: "ok", address: { active: false, email } });
    const row = await db.captureAddress.findFirstOrThrow({ where: { projectId: project.id } });
    expect(row.active).toBe(false);
    // The token is kept, and the address is still found (so mail to it can be recorded).
    expect(await findCaptureAddress(row.token, db)).toMatchObject({
      id: row.id,
      active: false,
    });

    const again = await setAddressActive(admin, { projectId: project.id }, true, db, DOMAIN);
    expect(again).toMatchObject({ status: "ok", address: { active: true, email } });
    expect(await db.captureAddress.count({ where: { projectId: project.id } })).toBe(1);
  });

  it("turning off one that does not exist makes nothing", async () => {
    const { admin, project } = await world();
    expect(await setAddressActive(admin, { projectId: project.id }, false, db, DOMAIN)).toEqual({
      status: "gone",
    });
    expect(await db.captureAddress.count({ where: { projectId: project.id } })).toBe(0);
  });

  it("stay one row when two clicks race", async () => {
    const { admin, project } = await world();
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        setAddressActive(admin, { projectId: project.id }, true, db, DOMAIN),
      ),
    );
    for (const r of results) expect(r.status).toBe("ok");
    expect(await db.captureAddress.count({ where: { projectId: project.id } })).toBe(1);
  });

  it("do not exist for another workspace's project or a made-up id", async () => {
    const { admin, other, otherProject } = await world();
    const before = await counts(other.workspaceId);
    expect(await setAddressActive(admin, { projectId: otherProject.id }, true, db, DOMAIN)).toEqual({
      status: "gone",
    });
    expect(await setAddressActive(admin, { projectId: randomUUID() }, true, db, DOMAIN)).toEqual({
      status: "gone",
    });
    expect(await setAddressActive(admin, {}, true, db, DOMAIN)).toEqual({ status: "gone" });
    expect(await counts(other.workspaceId)).toEqual(before);
    expect(await db.captureAddress.count({ where: { projectId: otherProject.id } })).toBe(0);
  });

  it("cannot switch another workspace's address", async () => {
    const { admin, other } = await world();
    const theirs = (await read(other)).workspace;
    expect(await setAddressActive(admin, { addressId: theirs.id }, false, db, DOMAIN)).toEqual({
      status: "gone",
    });
    expect((await read(other)).workspace.active).toBe(true);
  });
});

describe("rotating", () => {
  it("makes a new token on the same row and the old one stops working at once", async () => {
    const { admin } = await world();
    const before = (await read(admin)).workspace;
    const oldToken = before.email.slice("capture+".length, -`@${DOMAIN}`.length);
    expect(await findCaptureAddress(oldToken, db)).toMatchObject({
      id: before.id,
      workspaceId: admin.workspaceId,
      projectId: null,
      active: true,
    });

    const result = await rotateAddress(admin, before.id, NOW, db, DOMAIN);
    expect(result.status).toBe("ok");
    const after = result.status === "ok" ? result.address : null;
    expect(after?.id).toBe(before.id);
    expect(after?.email).not.toBe(before.email);

    expect(await findCaptureAddress(oldToken, db)).toBeNull();
    const newToken = after!.email.slice("capture+".length, -`@${DOMAIN}`.length);
    expect(isCaptureToken(newToken)).toBe(true);
    expect(await findCaptureAddress(newToken, db)).toMatchObject({ id: before.id });
    const row = await db.captureAddress.findUniqueOrThrow({ where: { id: before.id } });
    expect(row.rotatedAt).toEqual(NOW);
    expect(await db.captureAddress.count({ where: { workspaceId: admin.workspaceId } })).toBe(1);
  });

  it("keeps a switched-off address off", async () => {
    const { admin, project } = await world();
    await setAddressActive(admin, { projectId: project.id }, true, db, DOMAIN);
    const settings = await read(admin);
    const address = settings.projects[0].address!;
    await setAddressActive(admin, { addressId: address.id }, false, db, DOMAIN);
    const rotated = await rotateAddress(admin, address.id, NOW, db, DOMAIN);
    expect(rotated).toMatchObject({ status: "ok", address: { active: false } });
  });

  it("does not touch another workspace's address", async () => {
    const { admin, other } = await world();
    const theirs = (await read(other)).workspace;
    expect(await rotateAddress(admin, theirs.id, NOW, db, DOMAIN)).toEqual({ status: "gone" });
    expect(await rotateAddress(admin, randomUUID(), NOW, db, DOMAIN)).toEqual({ status: "gone" });
    expect(await rotateAddress(admin, 42, NOW, db, DOMAIN)).toEqual({ status: "gone" });
    expect((await read(other)).workspace.email).toBe(theirs.email);
  });

  it("does not find a token that is not a token", async () => {
    for (const value of ["", "x", null, 7, "A".repeat(26), `${"a".repeat(25)}'`]) {
      expect(await findCaptureAddress(value, db)).toBeNull();
    }
  });
});

describe("rights", () => {
  it("lets only an Admin read or change anything", async () => {
    const { admin, project } = await world();
    const mine = await read(admin);
    const address = mine.workspace;
    const before = await counts(admin.workspaceId);

    for (const role of ["MANAGER", "MEMBER", "GUEST", "CLIENT"] as const) {
      const user = await person(admin.workspaceId, role);
      expect(await getCaptureSettings(user, NOW, db, DOMAIN), role).toEqual({
        status: "denied",
      });
      expect(await setAddressActive(user, { projectId: project.id }, true, db, DOMAIN), role).toEqual({
        status: "denied",
      });
      expect(await setAddressActive(user, { addressId: address.id }, false, db, DOMAIN), role).toEqual({
        status: "denied",
      });
      expect(await rotateAddress(user, address.id, NOW, db, DOMAIN), role).toEqual({
        status: "denied",
      });
      expect(
        await addSender(user, { kind: "EMAIL", value: `a-${hex()}@example.test`, mapTo: "" }, db),
        role,
      ).toEqual({ status: "denied" });
      expect(await removeSender(user, randomUUID(), db), role).toEqual({ status: "denied" });
    }
    expect(await counts(admin.workspaceId)).toEqual(before);
    expect((await read(admin)).workspace).toEqual(address);
  });

  it("refuses an Admin who was deactivated while the page was open", async () => {
    const { admin } = await world();
    const second = await person(admin.workspaceId, "ADMIN");
    const address = (await read(second)).workspace;
    await db.membership.update({
      where: { id: second.membershipId },
      data: { deactivatedAt: new Date() },
    });
    const before = await counts(admin.workspaceId);
    expect(await rotateAddress(second, address.id, NOW, db, DOMAIN)).toEqual({ status: "denied" });
    expect(await setAddressActive(second, { addressId: address.id }, false, db, DOMAIN)).toEqual({
      status: "denied",
    });
    expect(
      await addSender(second, { kind: "EMAIL", value: `a-${hex()}@example.test`, mapTo: "" }, db),
    ).toEqual({ status: "denied" });
    expect(await counts(admin.workspaceId)).toEqual(before);
    expect((await read(admin)).workspace.email).toBe(address.email);
  });

  it("refuses an Admin whose role was changed while the page was open", async () => {
    const { admin } = await world();
    const second = await person(admin.workspaceId, "ADMIN");
    await db.membership.update({
      where: { id: second.membershipId },
      data: { role: "MANAGER" },
    });
    expect(
      await addSender(second, { kind: "EMAIL", value: `a-${hex()}@example.test`, mapTo: "" }, db),
    ).toEqual({ status: "denied" });
    expect(await removeSender(second, randomUUID(), db)).toEqual({ status: "denied" });
  });
});

describe("allowed senders", () => {
  it("are stored lowercased, listed oldest first, and removed", async () => {
    const { admin } = await world();
    const mail = `Orders-${hex()}@Northwind.Example`;
    const domain = `Cedar-${hex()}.Example`;
    const one = await addSender(admin, { kind: "EMAIL", value: ` ${mail} `, mapTo: "" }, db);
    const two = await addSender(admin, { kind: "DOMAIN", value: domain, mapTo: "" }, db);
    expect(one).toMatchObject({ status: "ok", sender: { kind: "EMAIL", value: mail.toLowerCase(), mappedTo: null } });
    expect(two).toMatchObject({ status: "ok", sender: { kind: "DOMAIN", value: domain.toLowerCase() } });

    const listed = (await read(admin)).senders;
    expect(listed.map((s) => s.value)).toEqual([mail.toLowerCase(), domain.toLowerCase()]);

    const id = one.status === "ok" ? one.sender.id : "";
    expect(await removeSender(admin, id, db)).toEqual({ status: "ok", removed: true });
    expect((await read(admin)).senders.map((s) => s.value)).toEqual([domain.toLowerCase()]);
    // Removing it again is fine: the list is what the Admin wanted.
    expect(await removeSender(admin, id, db)).toEqual({ status: "ok", removed: false });
  });

  it("refuse a duplicate in any letter case, per type, and allow the same in another workspace", async () => {
    const { admin, other } = await world();
    const value = `dup-${hex()}@northwind.example`;
    expect((await addSender(admin, { kind: "EMAIL", value, mapTo: "" }, db)).status).toBe("ok");
    expect(
      await addSender(admin, { kind: "EMAIL", value: value.toUpperCase(), mapTo: "" }, db),
    ).toEqual({ status: "duplicate", message: `${value} is already allowed.` });
    expect((await read(admin)).senders).toHaveLength(1);
    expect((await addSender(other, { kind: "EMAIL", value, mapTo: "" }, db)).status).toBe("ok");
    const domain = `${hex()}.example`;
    expect((await addSender(admin, { kind: "DOMAIN", value: domain, mapTo: "" }, db)).status).toBe("ok");
    expect((await addSender(admin, { kind: "DOMAIN", value: domain, mapTo: "" }, db)).status).toBe(
      "duplicate",
    );
  });

  it("refuse values that are not an address or a domain, and store nothing", async () => {
    const { admin } = await world();
    const bad = [
      { kind: "EMAIL", value: "orders@northwind" },
      { kind: "EMAIL", value: "" },
      { kind: "DOMAIN", value: "@northwind.example/mail" },
      { kind: "DOMAIN", value: "a@b.example" },
      { kind: "PHONE", value: "+911234567890" },
      { kind: "EMAIL", value: 12 },
      { kind: undefined, value: "a@b.example" },
    ];
    for (const input of bad) {
      expect(await addSender(admin, { ...input, mapTo: "" }, db), JSON.stringify(input)).toMatchObject({
        status: "invalid",
      });
    }
    expect((await counts(admin.workspaceId)).senders).toBe(0);
  });

  it("can name a client or a person, and show it", async () => {
    const { admin, client } = await world();
    const staff = await person(admin.workspaceId, "MEMBER");
    const mapped = await addSender(
      admin,
      { kind: "DOMAIN", value: `${hex()}.example`, mapTo: `client:${client.id}` },
      db,
    );
    expect(mapped).toMatchObject({
      status: "ok",
      sender: { mappedTo: `Client: ${client.name}` },
    });
    const byPerson = await addSender(
      admin,
      { kind: "EMAIL", value: `p-${hex()}@example.test`, mapTo: `person:${staff.membershipId}` },
      db,
    );
    expect(byPerson).toMatchObject({ status: "ok", sender: { mappedTo: expect.stringMatching(/^Person: P MEMBER /) } });
    const rows = await db.allowedSender.findMany({ where: { workspaceId: admin.workspaceId } });
    expect(rows.filter((r) => r.clientId === client.id)).toHaveLength(1);
    expect(rows.filter((r) => r.membershipId === staff.membershipId)).toHaveLength(1);
    // Offered for mapping: staff only, the client's name.
    const offered = await read(admin);
    expect(offered.clients.map((c) => c.id)).toContain(client.id);
    expect(offered.people.map((p) => p.id)).toContain(staff.membershipId);
  });

  it("cannot be mapped to another workspace's client or person, or to a client user", async () => {
    const { admin, other, otherClient } = await world();
    const theirs = await person(other.workspaceId, "MEMBER");
    const clientUser = await person(admin.workspaceId, "CLIENT");
    for (const mapTo of [
      `client:${otherClient.id}`,
      `person:${theirs.membershipId}`,
      `person:${clientUser.membershipId}`,
      `client:${randomUUID()}`,
      "client:",
      "team:abc",
      "garbage",
    ]) {
      const result = await addSender(
        admin,
        { kind: "EMAIL", value: `m-${hex()}@example.test`, mapTo },
        db,
      );
      expect(result.status, mapTo).toBe("invalid");
    }
    expect((await counts(admin.workspaceId)).senders).toBe(0);
  });

  it("cannot remove another workspace's sender", async () => {
    const { admin, other } = await world();
    const theirs = await addSender(other, { kind: "EMAIL", value: `t-${hex()}@example.test`, mapTo: "" }, db);
    const id = theirs.status === "ok" ? theirs.sender.id : "";
    expect(await removeSender(admin, id, db)).toEqual({ status: "ok", removed: false });
    expect(await removeSender(admin, 5, db)).toEqual({ status: "ok", removed: false });
    expect((await read(other)).senders.map((s) => s.id)).toEqual([id]);
  });

  it("are not shown to another workspace", async () => {
    const { admin, other } = await world();
    await addSender(admin, { kind: "EMAIL", value: `s-${hex()}@example.test`, mapTo: "" }, db);
    expect((await read(other)).senders).toEqual([]);
  });
});

describe("messages not turned into work", () => {
  const message = (
    workspaceId: string,
    over: Partial<{
      outcome: "CREATED" | "UNMATCHED" | "REJECTED_SENDER" | "REJECTED_ADDRESS" | "DUPLICATE";
      receivedAt: Date;
      reason: string | null;
      addressId: string | null;
      senderHash: string;
      subject: string | null;
    }> = {},
  ) =>
    db.inboundMessage.create({
      data: {
        workspaceId,
        channel: "EMAIL",
        dedupeKey: randomBytes(16).toString("hex"),
        receivedAt: new Date("2026-12-19T09:00:00Z"),
        senderHash: randomBytes(32).toString("hex"),
        outcome: "UNMATCHED",
        reason: "no_match",
        ...over,
      },
    });

  it("is empty for a new workspace", async () => {
    const { admin } = await world();
    expect((await read(admin)).unmatched).toEqual({ rows: [], total: 0 });
  });

  it("lists rejected and unmatched messages of the last 30 days, newest first, as metadata", async () => {
    const { admin, other, project } = await world();
    const settings = await read(admin);
    await setAddressActive(admin, { projectId: project.id }, true, db, DOMAIN);
    const projectAddress = (await read(admin)).projects[0].address!;

    const hash = randomBytes(32).toString("hex");
    await message(admin.workspaceId, {
      outcome: "REJECTED_SENDER",
      reason: "not_allowed",
      addressId: settings.workspace.id,
      receivedAt: new Date("2026-12-20T09:14:00Z"),
      senderHash: hash,
    });
    await message(admin.workspaceId, {
      outcome: "REJECTED_ADDRESS",
      reason: "address_off",
      addressId: projectAddress.id,
      receivedAt: new Date("2026-12-19T17:48:00Z"),
    });
    await message(admin.workspaceId, {
      outcome: "UNMATCHED",
      receivedAt: new Date("2026-12-18T10:05:00Z"),
      subject: "Secret subject",
    });
    // Not listed: it became work, is a duplicate, is older than 30 days, or is
    // another workspace's.
    await message(admin.workspaceId, { outcome: "CREATED", reason: null });
    await message(admin.workspaceId, { outcome: "DUPLICATE", reason: null });
    await message(admin.workspaceId, { receivedAt: new Date("2026-11-19T09:59:00Z") });
    await message(other.workspaceId, { outcome: "REJECTED_SENDER" });

    const { unmatched } = await read(admin);
    expect(unmatched.total).toBe(3);
    expect(unmatched.rows.map((m) => m.outcome)).toEqual([
      "REJECTED_SENDER",
      "REJECTED_ADDRESS",
      "UNMATCHED",
    ]);
    expect(unmatched.rows.map((m) => m.sentTo)).toEqual([
      "Workspace",
      project.name,
      "Unknown address",
    ]);
    // Eight characters of the hash, never the whole of it.
    expect(unmatched.rows[0].senderHash).toBe(hash.slice(0, 8));
    expect(JSON.stringify(unmatched)).not.toContain(hash);
    // Metadata only: nothing of a subject or body is in what the screen gets.
    const keys = new Set(unmatched.rows.flatMap((row) => Object.keys(row)));
    expect([...keys].sort()).toEqual(
      [
        "channel",
        "id",
        "outcome",
        "reason",
        "receivedAt",
        "senderHash",
        "sentTo",
        "taskKey",
      ].sort(),
    );
    expect(JSON.stringify(unmatched)).not.toContain("Secret subject");
  });

  it("returns at most 50 rows and the true total", async () => {
    const { admin } = await world();
    await db.inboundMessage.createMany({
      data: Array.from({ length: 55 }, (_, i) => ({
        workspaceId: admin.workspaceId,
        channel: "EMAIL" as const,
        dedupeKey: randomBytes(16).toString("hex"),
        receivedAt: new Date(NOW.getTime() - i * 60_000),
        senderHash: randomBytes(32).toString("hex"),
        outcome: "UNMATCHED" as const,
      })),
    });
    const { unmatched } = await read(admin);
    expect(unmatched.rows).toHaveLength(50);
    expect(unmatched.total).toBe(55);
  });

  it("refuses a repeated dedupe key", async () => {
    const { admin } = await world();
    const first = await message(admin.workspaceId);
    await expect(
      db.inboundMessage.create({
        data: {
          workspaceId: admin.workspaceId,
          channel: "EMAIL",
          dedupeKey: first.dedupeKey,
          receivedAt: NOW,
          senderHash: "h",
          outcome: "UNMATCHED",
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });
});
