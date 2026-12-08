export class MissingWorkspaceContextError extends Error {
  constructor() {
    super("A workspace context with a non-empty workspaceId is required.");
    this.name = "MissingWorkspaceContextError";
  }
}

/**
 * Deliberately the same for a missing record, another workspace's record and an
 * unusable id, so callers cannot tell them apart.
 */
export class NotFoundError extends Error {
  constructor() {
    super("Not found.");
    this.name = "NotFoundError";
  }
}

/**
 * Deliberately the same for an unknown user and one who already has a
 * membership, in this workspace or another.
 */
export class MemberNotAddedError extends Error {
  constructor() {
    super("That member could not be added.");
    this.name = "MemberNotAddedError";
  }
}

/** A query reached the database client without the required tenant scope. */
export class TenantGuardError extends Error {
  constructor(reason: string) {
    super(`Tenant guard: ${reason}`);
    this.name = "TenantGuardError";
  }
}
