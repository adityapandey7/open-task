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
    ["Workspace", "update", { where: { id: "w" }, data: { name: "n" } }],
  ])("allows a scoped %s.%s", (model, operation, args) => {
    expect(check(model, operation, args)).not.toThrow();
  });

  it.each([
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
  ])("denies: %s", (_name, model, operation, args) => {
    expect(check(model, operation, args)).toThrow(TenantGuardError);
  });
});
