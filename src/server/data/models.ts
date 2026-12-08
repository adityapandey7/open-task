import type { Prisma } from "../../generated/prisma/client";

/**
 * - tenant: belongs to one workspace; reachable only with that workspace's id.
 * - global: shared across workspaces; looked up outside the tenant data layer.
 * - system: infrastructure; never reachable through the tenant data layer.
 */
export type ModelScope =
  | { kind: "tenant"; key: "workspaceId" | "id" }
  | { kind: "global" }
  | { kind: "system" };

const tenant = { kind: "tenant", key: "workspaceId" } as const;

/** Every Prisma model must be listed. The guard denies anything that is not. */
export const MODEL_SCOPES: Record<Prisma.ModelName, ModelScope> = {
  // The workspace is its own tenant, so it is scoped by its id.
  Workspace: { kind: "tenant", key: "id" },
  Membership: tenant,
  User: { kind: "global" },
  Session: { kind: "system" },
  VerificationToken: { kind: "system" },
  OutboundEmail: { kind: "system" },
  AppMeta: { kind: "system" },
};
