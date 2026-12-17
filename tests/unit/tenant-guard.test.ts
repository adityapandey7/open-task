import { describe, expect, it } from "vitest";
import { TenantGuardError } from "../../src/server/data/errors";
import { assertTenantScoped } from "../../src/server/data/guard";

const check = (model: string | undefined, operation: string, args?: unknown) =>
  () => assertTenantScoped(model, operation, args);

describe("assertTenantScoped", () => {
  it.each([
    ["Membership", "findMany", { where: { workspaceId: "w" } }],
    ["Membership", "create", { data: { workspaceId: "w", userId: "u" } }],
    ["Membership", "createMany", { data: [{ workspaceId: "w" }] }],
    ["Membership", "update", { where: { workspaceId: "w" }, data: { x: null } }],
    ["Workspace", "findUnique", { where: { id: "w" } }],
    ["Invitation", "deleteMany", { where: { workspaceId: "w" } }],
    ["Workspace", "update", { where: { id: "w" }, data: { name: "n" } }],
    // Saved views (S52): a tenant model that may be changed and deleted.
    ["SavedView", "findMany", { where: { workspaceId: "w", ownerId: "m" } }],
    ["SavedView", "create", { data: { workspaceId: "w", ownerId: "m", name: "n" } }],
    ["SavedView", "update", { where: { workspaceId: "w", id: "v" }, data: { name: "n" } }],
    ["SavedView", "deleteMany", { where: { workspaceId: "w", id: "v" } }],
    // Notifications (E07 S124): a tenant model; only `readAt` is ever changed.
    ["Notification", "findMany", { where: { workspaceId: "w", recipientId: "m" } }],
    ["Notification", "createMany", { data: [{ workspaceId: "w", recipientId: "m", dedupeKey: "k" }], skipDuplicates: true }],
    ["Notification", "updateMany", { where: { workspaceId: "w", recipientId: "m" }, data: { readAt: new Date() } }],
    // Notification choices (E07 S59): replaced as a whole by their owner.
    ["NotificationPreference", "findMany", { where: { workspaceId: "w", membershipId: { in: ["m"] } } }],
    ["NotificationPreference", "deleteMany", { where: { workspaceId: "w", membershipId: "m" } }],
    ["NotificationPreference", "createMany", { data: [{ workspaceId: "w", membershipId: "m", event: "ASSIGNED", channel: "EMAIL", enabled: false }] }],
    // The outbox and the job queue: add only, naming the workspace (S42).
    ["OutboundEmail", "create", { data: { workspaceId: "w", to: "a@b.c" } }],
    ["OutboundWhatsApp", "create", { data: { workspaceId: "w", params: { a: "b" } } }],
    ["ScheduledJob", "createMany", { data: [{ workspaceId: "w", payload: { a: "b" } }], skipDuplicates: true }],
  ])("allows a scoped %s.%s", (model, operation, args) => {
    expect(check(model, operation, args)).not.toThrow();
  });

  it.each([
    ["a saved view with no workspace", "SavedView", "findMany", { where: { ownerId: "m" } }],
    ["a saved view moved elsewhere", "SavedView", "update", { where: { workspaceId: "w", id: "v" }, data: { workspaceId: "x" } }],
    ["a saved view relation write", "SavedView", "create", { data: { workspaceId: "w", owner: { connect: { id: "m" } } } }],
    ["a notification read with no workspace", "Notification", "findMany", { where: { recipientId: "m" } }],
    ["a notification stored with no workspace", "Notification", "createMany", { data: [{ recipientId: "m" }] }],
    ["a notification moved elsewhere", "Notification", "updateMany", { where: { workspaceId: "w" }, data: { workspaceId: "x" } }],
    ["a notification relation write", "Notification", "create", { data: { workspaceId: "w", task: { connect: { id: "t" } } } }],
    ["choices read with no workspace", "NotificationPreference", "findMany", { where: { membershipId: "m" } }],
    ["choices removed with no workspace", "NotificationPreference", "deleteMany", { where: { membershipId: "m" } }],
    ["choices stored with no workspace", "NotificationPreference", "createMany", { data: [{ membershipId: "m" }] }],
    ["a choice relation write", "NotificationPreference", "create", { data: { workspaceId: "w", membership: { connect: { id: "m" } } } }],
    ["unscoped invitation", "Invitation", "findUnique", { where: { tokenHash: "h" } }],
    ["no args", "Membership", "findMany", undefined],
    ["no workspaceId", "Membership", "findMany", { where: { id: "m" } }],
    ["empty", "Membership", "findMany", { where: { workspaceId: "" } }],
    ["filter object", "Membership", "findMany", { where: { workspaceId: { not: "w" } } }],
    ["nested only", "Membership", "findMany", { where: { AND: [{ workspaceId: "w" }] } }],
    ["workspaceId on Workspace", "Workspace", "findFirst", { where: { workspaceId: "w" } }],
    ["one bad row", "Membership", "createMany", { data: [{ workspaceId: "w" }, {}] }],
    ["missing data", "Membership", "create", {}],
    ["relation write", "Membership", "create", { data: { workspaceId: "w", user: { connect: { id: "u" } } } }],
    ["moving a row", "Membership", "updateMany", { where: { workspaceId: "w" }, data: { workspaceId: "x" } }],
    ["renaming the id", "Workspace", "update", { where: { id: "w" }, data: { id: "x" } }],
    ["upsert", "Membership", "upsert", { where: { workspaceId: "w" } }],
    ["unknown operation", "Membership", "findRaw", { where: { workspaceId: "w" } }],
    ["global model", "User", "findMany", { where: { workspaceId: "w" } }],
    ["system model", "AppMeta", "findMany", { where: { workspaceId: "w" } }],
    ["unclassified model", "Invoice", "findMany", { where: { workspaceId: "w" } }],
    ["inherited name", "toString", "findMany", { where: { workspaceId: "w" } }],
    ["raw query", undefined, "$queryRaw", {}],
    ["reading the outbox", "OutboundEmail", "findMany", { where: { workspaceId: "w" } }],
    ["reading the queue", "ScheduledJob", "findUnique", { where: { workspaceId: "w" } }],
    ["changing the outbox", "OutboundWhatsApp", "updateMany", { where: { workspaceId: "w" }, data: { status: "SENT" } }],
    ["deleting from the queue", "ScheduledJob", "deleteMany", { where: { workspaceId: "w" } }],
    ["an outbox row with no workspace", "OutboundEmail", "create", { data: { to: "a@b.c" } }],
    ["an outbox row with a blank workspace", "OutboundEmail", "create", { data: { workspaceId: "", to: "a@b.c" } }],
    ["one outbox row with no workspace", "OutboundWhatsApp", "createMany", { data: [{ workspaceId: "w" }, {}] }],
    ["an outbox upsert", "OutboundEmail", "upsert", { where: { workspaceId: "w" } }],
  ])("denies: %s", (_name, model, operation, args) => {
    expect(check(model, operation, args)).toThrow(TenantGuardError);
  });
});
