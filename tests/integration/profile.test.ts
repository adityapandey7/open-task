// S40: a person's own phone number and WhatsApp choice. Saved together, consent
// times set on the server, only for the signed-in person, and never in anyone
// else's lists.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { mayWhatsApp } from "../../src/lib/whatsapp-consent";
import { getOwnProfile, saveOwnProfile } from "../../src/server/auth/profile";
import { listClientUsers } from "../../src/server/auth/client-users";
import { listTeam } from "../../src/server/auth/team";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { findActiveActor, type Actor } from "../../src/server/identity";
import { getPortalPeople } from "../../src/server/portal/people";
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

const address = (label: string) =>
  `${label}-${randomUUID().slice(0, 8)}@example.test`;

async function person(
  workspaceId: string,
  role: Actor["role"],
  name: string,
  clientId: string | null = null,
): Promise<Actor> {
  const user = await db.user.create({ data: { email: address("p"), name } });
  await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  return (await findActiveActor({ userId: user.id }, db))!;
}

async function studio() {
  const { id: workspaceId } = await db.workspace.create({
    data: { name: "Brightlane Studio" },
  });
  const admin = await person(workspaceId, "ADMIN", "Priya Sharma");
  const member = await person(workspaceId, "MEMBER", "Neha Joshi");
  const acme = await forWorkspace(admin, db).clients.create("Acme Retail");
  const anita = await person(workspaceId, "CLIENT", "Anita Rao", acme.id);
  const karan = await person(workspaceId, "CLIENT", "Karan Malhotra", acme.id);
  return { workspaceId, admin, member, acme, anita, karan };
}

const stored = (actor: Actor) =>
  db.user.findUniqueOrThrow({
    where: { id: actor.userId },
    select: { phone: true, whatsappOptInAt: true, whatsappOptOutAt: true },
  });

const T1 = new Date("2026-12-08T10:42:00Z");
const T2 = new Date("2026-12-09T11:00:00Z");
const T3 = new Date("2026-12-10T05:35:00Z");
const NONE = { phone: null, whatsappOptInAt: null, whatsappOptOutAt: null };

const save = (
  actor: Actor,
  phone: unknown,
  whatsapp: unknown,
  now: Date = T1,
) => saveOwnProfile(actor, { phone, whatsapp }, db, now);

describe("saving a number and opting in", () => {
  it("stores the number as E.164 and records the consent time on the server", async () => {
    const { admin } = await studio();
    expect(await getOwnProfile(admin, db)).toMatchObject({
      phone: null,
      whatsappOn: false,
    });
    const result = await save(admin, "98765 43210", true, T1);
    expect(result).toMatchObject({
      status: "ok",
      profile: {
        phone: "+919876543210",
        phoneDisplay: "+91 98765 43210",
        whatsappOn: true,
        optInAt: T1,
        optOutAt: null,
      },
    });
    expect(await stored(admin)).toEqual({
      phone: "+919876543210",
      whatsappOptInAt: T1,
      whatsappOptOutAt: null,
    });
    expect(mayWhatsApp(await stored(admin))).toBe(true);
  });

  it("works the same for a client user", async () => {
    const { anita } = await studio();
    expect(await save(anita, "+44 20 7946 0958", true, T1)).toMatchObject({
      status: "ok",
      profile: { phone: "+442079460958", whatsappOn: true, optInAt: T1 },
    });
  });

  it("keeps WhatsApp off when only the number is saved", async () => {
    const { member } = await studio();
    expect(await save(member, "9876543210", false)).toMatchObject({
      status: "ok",
      profile: { phone: "+919876543210", whatsappOn: false, optInAt: null },
    });
    expect(mayWhatsApp(await stored(member))).toBe(false);
  });

  it("leaves the first consent time alone when saved again unchanged", async () => {
    const { admin } = await studio();
    await save(admin, "9876543210", true, T1);
    await save(admin, "+91 98765 43210", true, T2);
    expect((await stored(admin)).whatsappOptInAt).toEqual(T1);
  });

  it("counts a new number with WhatsApp still on as a new agreement", async () => {
    const { admin } = await studio();
    await save(admin, "9876543210", true, T1);
    await save(admin, "9123456789", true, T2);
    expect(await stored(admin)).toEqual({
      phone: "+919123456789",
      whatsappOptInAt: T2,
      whatsappOptOutAt: null,
    });
  });
});

describe("opting out", () => {
  it("records the opt-out time, keeps the number and the opt-in time", async () => {
    const { admin } = await studio();
    await save(admin, "9876543210", true, T1);
    expect(await save(admin, "9876543210", false, T2)).toMatchObject({
      status: "ok",
      profile: { whatsappOn: false, optInAt: T1, optOutAt: T2 },
    });
    const row = await stored(admin);
    expect(row).toEqual({
      phone: "+919876543210",
      whatsappOptInAt: T1,
      whatsappOptOutAt: T2,
    });
    expect(mayWhatsApp(row)).toBe(false);
  });

  it("records a new opt-in time when turned on again, and keeps the old opt-out", async () => {
    const { admin } = await studio();
    await save(admin, "9876543210", true, T1);
    await save(admin, "9876543210", false, T2);
    await save(admin, "9876543210", true, T3);
    const row = await stored(admin);
    expect(row).toMatchObject({ whatsappOptInAt: T3, whatsappOptOutAt: T2 });
    expect(mayWhatsApp(row)).toBe(true);
  });

  it("does not stamp an opt-out when it was never on", async () => {
    const { admin } = await studio();
    await save(admin, "9876543210", false, T1);
    await save(admin, "9876543210", false, T2);
    expect(await stored(admin)).toMatchObject({
      whatsappOptInAt: null,
      whatsappOptOutAt: null,
    });
  });

  it("turns WhatsApp off when the number is removed", async () => {
    const { admin } = await studio();
    await save(admin, "9876543210", true, T1);
    expect(await save(admin, "", false, T2)).toMatchObject({
      status: "ok",
      profile: { phone: null, whatsappOn: false, optOutAt: T2 },
    });
    const row = await stored(admin);
    expect(row.phone).toBeNull();
    expect(mayWhatsApp(row)).toBe(false);
  });

  it("does the same when the box is still ticked, as the form promises", async () => {
    const { admin } = await studio();
    await save(admin, "9876543210", true, T1);
    expect(await save(admin, "", true, T2)).toMatchObject({
      status: "ok",
      profile: { phone: null, whatsappOn: false, optOutAt: T2 },
    });
    expect(mayWhatsApp(await stored(admin))).toBe(false);
  });
});

describe("what is refused", () => {
  it("refuses opting in without a number and saves nothing", async () => {
    const { admin } = await studio();
    for (const phone of ["", "   "]) {
      expect(await save(admin, phone, true)).toMatchObject({
        status: "needphone",
      });
    }
    expect(await stored(admin)).toEqual(NONE);
  });

  it("refuses a bad number and saves nothing, the choice included", async () => {
    const { admin } = await studio();
    await save(admin, "9876543210", false, T1);
    const before = await stored(admin);
    for (const phone of ["98765 4321", "+0123", "abc", "+91 98765 43210x", 9876543210, null]) {
      expect(await save(admin, phone, true, T2), String(phone)).toMatchObject({
        status: "invalid",
      });
    }
    expect(await stored(admin)).toEqual(before);
  });

  it("refuses a choice that is not true or false", async () => {
    const { admin } = await studio();
    for (const whatsapp of ["true", 1, null, undefined, {}]) {
      expect(await save(admin, "9876543210", whatsapp)).toMatchObject({
        status: "invalid",
      });
    }
    expect(await stored(admin)).toEqual(NONE);
  });

  it("changes nobody else, and says nothing for a user that is gone", async () => {
    const s = await studio();
    await save(s.admin, "9876543210", true, T1);
    expect(await stored(s.member)).toEqual(NONE);
    expect(await stored(s.anita)).toEqual(NONE);
    expect(
      await saveOwnProfile({ userId: randomUUID() }, { phone: "9876543210", whatsapp: true }, db),
    ).toBeNull();
    expect(
      await saveOwnProfile({ userId: "" }, { phone: "9876543210", whatsapp: true }, db),
    ).toBeNull();
    expect(await getOwnProfile({ userId: randomUUID() }, db)).toBeNull();
  });

  it("stamps one opt-in when two saves turn it on at once", async () => {
    const { admin } = await studio();
    await Promise.all([
      save(admin, "9876543210", true, T1),
      save(admin, "9876543210", true, T2),
    ]);
    const row = await stored(admin);
    expect([T1.getTime(), T2.getTime()]).toContain(row.whatsappOptInAt!.getTime());
    expect(row.whatsappOptOutAt).toBeNull();
  });
});

describe("what the database itself refuses", () => {
  it("opt-in without a number", async () => {
    const { admin } = await studio();
    await expect(
      db.user.update({
        where: { id: admin.userId },
        data: { whatsappOptInAt: T1 },
      }),
    ).rejects.toThrow();
    expect(await stored(admin)).toEqual(NONE);
  });

  it("removing the number while opted in, but not after an opt-out", async () => {
    const { admin, member } = await studio();
    await save(admin, "9876543210", true, T1);
    await expect(
      db.user.update({ where: { id: admin.userId }, data: { phone: null } }),
    ).rejects.toThrow();
    await save(member, "9876543210", true, T1);
    await save(member, "9876543210", false, T2);
    await db.user.update({ where: { id: member.userId }, data: { phone: null } });
  });

  it("a number that is not E.164", async () => {
    const { admin } = await studio();
    for (const phone of ["9876543210", "+0123456789", "+91 98765 43210", "+1234567", "+1234567890123456"]) {
      await expect(
        db.user.update({ where: { id: admin.userId }, data: { phone } }),
        phone,
      ).rejects.toThrow();
    }
  });
});

describe("nobody else's list has it", () => {
  it("shows no number or WhatsApp status of anyone, the viewer included", async () => {
    const s = await studio();
    const NUMBERS = ["9876500001", "9876500002", "9876500003", "9876500004"];
    const everyone = [s.admin, s.member, s.anita, s.karan];
    for (const [index, actor] of everyone.entries()) {
      await save(actor, NUMBERS[index], true, T1);
    }
    const data = forWorkspace(s.admin, db);
    const reads = {
      team: await listTeam(s.admin, db),
      people: await data.members.people(),
      clientUsers: await data.members.clientUsers(s.acme.id),
      clientRows: await listClientUsers(s.admin, s.acme.id, db),
      portalAsAnita: await getPortalPeople(s.anita, db),
      portalAsKaran: await getPortalPeople(s.karan, db),
    };
    expect(reads.team!.people.length).toBeGreaterThan(1);
    expect(reads.portalAsAnita!.people).toHaveLength(2);
    const text = JSON.stringify(reads);
    for (const number of NUMBERS) {
      expect(text).not.toContain(number);
    }
    expect(text.toLowerCase()).not.toMatch(/phone|whatsapp|optin|optout/);
  });
});
