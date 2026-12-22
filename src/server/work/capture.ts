// Forwarding addresses and allowed senders (E10 S80). Every function checks
// capture.manage (Admin only) itself and, for a write, checks the person's
// membership again against the database: a role removed while the page was open
// is refused. A token is secret: it is never logged here, in full or in part
// beyond `maskToken`. No Next.js imports.
import {
  captureAddress,
  captureDomain,
  checkSender,
  duplicateMessage,
  newCaptureToken,
  shortHash,
  UNMATCHED_DAYS,
} from "../../lib/capture";
import { taskKey } from "../../lib/task";
import { maskPhone } from "../../lib/whatsapp-reply";
import {
  forWorkspace,
  NameTakenError,
  NotFoundError,
  type AllowedSenderRecord,
  type CaptureAddressRecord,
  type UnmatchedMessageRecord,
} from "../data";
import { can } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";

export interface AddressView {
  id: string;
  /** The full address, `capture+<token>@<domain>`. */
  email: string;
  active: boolean;
}

export interface ProjectAddressView {
  projectId: string;
  name: string;
  clientName: string;
  /** Null until the project's address is first turned on. */
  address: AddressView | null;
}

export interface SenderView {
  id: string;
  kind: "EMAIL" | "DOMAIN" | "PHONE";
  /** A phone number is masked: only its last four digits (E10 S88). */
  value: string;
  /** "Client: Name" or "Person: Name"; null when not mapped. */
  mappedTo: string | null;
  createdAt: Date;
  /** A staff WhatsApp number: only its owner changes it, so there is no Remove (E10 S88). */
  readOnly?: boolean;
  /** WhatsApp is on but the person has not reviewed the replies text: replies are not read yet. */
  notReviewed?: boolean;
}

export interface UnmatchedView {
  id: string;
  receivedAt: Date;
  /** The first 8 characters of the sender hash; the whole hash is not returned. */
  senderHash: string;
  outcome: UnmatchedMessageRecord["outcome"];
  reason: string | null;
  /** "Email" or "WhatsApp" (E10 S88). */
  channel: "EMAIL" | "WHATSAPP";
  /** "Workspace", a project's name, "Reply address", "Unknown address" or "Business number". */
  sentTo: string;
  /** The short ID of the task a reply was matched to, "T-305" (E10 S85); null for none. */
  taskKey: string | null;
}

export interface CaptureSettings {
  workspace: AddressView;
  projects: ProjectAddressView[];
  senders: SenderView[];
  /** What a sender may be mapped to. */
  clients: { id: string; name: string }[];
  people: { id: string; label: string }[];
  unmatched: { rows: UnmatchedView[]; total: number };
}

export type CaptureRead =
  | { status: "denied" }
  | { status: "ok"; settings: CaptureSettings };

/** How many unmatched rows one read returns; the screen shows the first ones. */
export const UNMATCHED_READ = 50;

const MS_DAY = 24 * 60 * 60 * 1000;

const domainNow = () => captureDomain(process.env.INBOUND_EMAIL_DOMAIN);

const toAddress = (record: CaptureAddressRecord, domain: string): AddressView => ({
  id: record.id,
  email: captureAddress(record.token, domain),
  active: record.active,
});

const mappedTo = (sender: AllowedSenderRecord): string | null =>
  sender.client
    ? `Client: ${sender.client.name}`
    : sender.person
      ? `Person: ${sender.person.name ?? sender.person.email}`
      : null;

/** Everything the screen shows. Creates the workspace's own address the first time. */
export async function getCaptureSettings(
  actor: WorkActor,
  now: Date = new Date(),
  db?: Db,
  domain: string = domainNow(),
): Promise<CaptureRead> {
  if (!can(actor, "capture.manage")) return { status: "denied" };
  const data = forWorkspace(actor, db);
  const workspaceAddress = await data.captureAddresses.ensureWorkspace(
    newCaptureToken(),
  );
  const [addresses, projects, senders, numbers, clients, people, unmatched] =
    await Promise.all([
      data.captureAddresses.list(),
      data.projects.list(),
      data.allowedSenders.list(),
      data.members.whatsappNumbers(),
      data.clients.list(),
      data.members.people(),
      data.inboundMessages.listUnmatched(
        new Date(now.getTime() - UNMATCHED_DAYS * MS_DAY),
        UNMATCHED_READ,
      ),
    ]);
  const byProject = new Map(
    addresses.filter((a) => a.projectId !== null).map((a) => [a.projectId, a]),
  );
  const projectName = new Map(projects.map((p) => [p.id, p.name]));
  const addressLabel = new Map<string, string>(
    addresses.map((a) => [
      a.id,
      a.projectId === null ? "Workspace" : (projectName.get(a.projectId) ?? "Project"),
    ]),
  );
  return {
    status: "ok",
    settings: {
      workspace: toAddress(workspaceAddress, domain),
      projects: projects.map((project) => {
        const record = byProject.get(project.id);
        return {
          projectId: project.id,
          name: project.name,
          clientName: project.client.name,
          address: record ? toAddress(record, domain) : null,
        };
      }),
      senders: [
        ...senders.map((sender) => ({
          id: sender.id,
          kind: sender.kind,
          value: sender.value,
          mappedTo: mappedTo(sender),
          createdAt: sender.createdAt,
        })),
        // Registered WhatsApp numbers: derived from the staff profiles, read only.
        ...numbers.map((number) => ({
          id: `phone:${number.id}`,
          kind: "PHONE" as const,
          value: maskPhone(number.phone),
          mappedTo: `Person: ${number.name ?? number.email}`,
          createdAt: number.optInAt,
          readOnly: true,
          notReviewed: !number.reviewed,
        })),
      ],
      clients: clients.map((c) => ({ id: c.id, name: c.name })),
      people: people
        .filter((p) => p.role !== "CLIENT" && p.deactivatedAt === null)
        .map((p) => ({ id: p.id, label: p.name ?? p.email })),
      unmatched: {
        total: unmatched.total,
        rows: unmatched.rows.map((row) => ({
          id: row.id,
          receivedAt: row.receivedAt,
          // Only the short form leaves the server: the full hash is never sent to the page.
          senderHash: shortHash(row.senderHash),
          outcome: row.outcome,
          reason: row.reason,
          channel: row.channel,
          sentTo:
            row.channel === "WHATSAPP"
              ? "Business number"
              : row.addressId
                ? (addressLabel.get(row.addressId) ?? "Unknown address")
                : row.taskNumber !== null
                  ? "Reply address"
                  : "Unknown address",
          taskKey: row.taskNumber === null ? null : taskKey(row.taskNumber),
        })),
      },
    },
  };
}

export type AddressOutcome =
  | { status: "denied" }
  | { status: "gone" }
  | { status: "ok"; address: AddressView };

/** Whether the person is still an active Admin, read from the database now. */
async function stillAllowed(
  members: { get(id: string): Promise<{ role: string; deactivatedAt: Date | null }> },
  actor: WorkActor,
): Promise<boolean> {
  try {
    const asking = await members.get(actor.membershipId);
    return asking.deactivatedAt === null && asking.role === actor.role;
  } catch (error) {
    if (error instanceof NotFoundError) return false;
    throw error;
  }
}

/**
 * Turns an address on or off. For a project that has no address yet, "on"
 * creates it (with a new random token); "off" for one that has none is a no-op.
 */
export async function setAddressActive(
  actor: WorkActor,
  target: { addressId?: unknown; projectId?: unknown },
  on: unknown,
  db?: Db,
  domain: string = domainNow(),
): Promise<AddressOutcome> {
  if (!can(actor, "capture.manage")) return { status: "denied" };
  if (typeof on !== "boolean") throw new TypeError("On or off is needed.");
  const data = forWorkspace(actor, db);
  if (!(await stillAllowed(data.members, actor))) return { status: "denied" };
  try {
    if (typeof target.addressId === "string") {
      const record = await data.captureAddresses.get(target.addressId);
      if (!record) return { status: "gone" };
      await data.captureAddresses.setActive(record.id, on);
      return { status: "ok", address: toAddress({ ...record, active: on }, domain) };
    }
    if (typeof target.projectId !== "string") return { status: "gone" };
    const projectId = target.projectId;
    const existing = (await data.captureAddresses.list()).find(
      (a) => a.projectId === projectId,
    );
    if (existing) {
      await data.captureAddresses.setActive(existing.id, on);
      return { status: "ok", address: toAddress({ ...existing, active: on }, domain) };
    }
    // Nothing to turn off, and nothing to create when asking for off.
    if (!on) return { status: "gone" };
    try {
      const made = await data.captureAddresses.createForProject(
        projectId,
        newCaptureToken(),
      );
      return { status: "ok", address: toAddress(made, domain) };
    } catch (error) {
      // Made by another click meanwhile: use that one.
      if (!(error instanceof NameTakenError)) throw error;
      const now = (await data.captureAddresses.list()).find(
        (a) => a.projectId === projectId,
      );
      if (!now) throw error;
      await data.captureAddresses.setActive(now.id, true);
      return { status: "ok", address: toAddress({ ...now, active: true }, domain) };
    }
  } catch (error) {
    // A project that is not here (bad id, or another workspace's).
    if (error instanceof NotFoundError) return { status: "gone" };
    throw error;
  }
}

/** A new token for the same address; the old one stops working at once. */
export async function rotateAddress(
  actor: WorkActor,
  addressId: unknown,
  now: Date = new Date(),
  db?: Db,
  domain: string = domainNow(),
): Promise<AddressOutcome> {
  if (!can(actor, "capture.manage")) return { status: "denied" };
  if (typeof addressId !== "string") return { status: "gone" };
  return forWorkspace(actor, db).transaction(async (tx): Promise<AddressOutcome> => {
    const asking = await tx.members.hold(actor.membershipId);
    if (!asking || asking.deactivatedAt !== null || asking.role !== actor.role) {
      return { status: "denied" };
    }
    const record = await tx.captureAddresses.get(addressId);
    if (!record) return { status: "gone" };
    const token = newCaptureToken();
    if (!(await tx.captureAddresses.rotate(record.id, token, now))) {
      return { status: "gone" };
    }
    return {
      status: "ok",
      address: toAddress({ ...record, token, rotatedAt: now }, domain),
    };
  });
}

export type AddSenderOutcome =
  | { status: "denied" }
  | { status: "invalid"; message: string }
  | { status: "duplicate"; message: string }
  | { status: "ok"; sender: SenderView };

/**
 * `mapTo` is "" (no mapping), "client:<id>" or "person:<id>". A mapping only
 * says whose mail it is; it never lets mail change an existing task (S81).
 */
export async function addSender(
  actor: WorkActor,
  input: { kind: unknown; value: unknown; mapTo: unknown },
  db?: Db,
): Promise<AddSenderOutcome> {
  if (!can(actor, "capture.manage")) return { status: "denied" };
  const checked = checkSender(input.kind, input.value);
  if (!checked.ok) return { status: "invalid", message: checked.message };
  const mapTo = typeof input.mapTo === "string" ? input.mapTo : "";
  const [mapKind, mapId] = mapTo.split(":");
  if (mapTo !== "" && (!["client", "person"].includes(mapKind) || !mapId)) {
    return { status: "invalid", message: "Choose a client, a person, or no mapping." };
  }
  const data = forWorkspace(actor, db);
  if (!(await stillAllowed(data.members, actor))) return { status: "denied" };
  const gone = {
    status: "invalid",
    message: "That client or person is no longer available. Choose again.",
  } as const;
  try {
    let clientId: string | null = null;
    let membershipId: string | null = null;
    if (mapKind === "client") {
      clientId = (await data.clients.get(mapId)).id;
    } else if (mapKind === "person") {
      const person = await data.members.get(mapId);
      if (person.role === "CLIENT" || person.deactivatedAt !== null) return gone;
      membershipId = person.id;
    }
    const kind = input.kind as "EMAIL" | "DOMAIN";
    const row = await data.allowedSenders.add(kind, checked.value, {
      clientId,
      membershipId,
    });
    return {
      status: "ok",
      sender: {
        id: row.id,
        kind: row.kind,
        value: row.value,
        mappedTo: mappedTo(row),
        createdAt: row.createdAt,
      },
    };
  } catch (error) {
    if (error instanceof NameTakenError) {
      return { status: "duplicate", message: duplicateMessage(checked.value) };
    }
    if (error instanceof NotFoundError) return gone;
    throw error;
  }
}

export type RemoveSenderOutcome =
  | { status: "denied" }
  | { status: "ok"; removed: boolean };

/** Removing one that is already gone is fine: the list is what the Admin wanted. */
export async function removeSender(
  actor: WorkActor,
  id: unknown,
  db?: Db,
): Promise<RemoveSenderOutcome> {
  if (!can(actor, "capture.manage")) return { status: "denied" };
  if (typeof id !== "string") return { status: "ok", removed: false };
  const data = forWorkspace(actor, db);
  if (!(await stillAllowed(data.members, actor))) return { status: "denied" };
  return { status: "ok", removed: await data.allowedSenders.remove(id) };
}
