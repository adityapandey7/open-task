// The only way features reach tenant data.
import {
  Prisma,
  type Membership,
  type PrismaClient,
  type Role,
  type Workspace,
} from "../../generated/prisma/client";
import { defaultDbClient } from "../db";
import {
  MemberNotAddedError,
  MissingWorkspaceContextError,
  NotFoundError,
} from "./errors";
import { withTenantGuard } from "./guard";

export {
  MemberNotAddedError,
  MissingWorkspaceContextError,
  NotFoundError,
  TenantGuardError,
} from "./errors";
export type { Membership, Role, Workspace };

export interface WorkspaceContext {
  workspaceId: string;
}

export interface MemberFilter {
  userId?: string;
  role?: Role;
  deactivatedAt?: Date | null;
}

export interface NewMember {
  userId: string;
  role: Role;
}

export interface MemberChanges {
  role?: Role;
  deactivatedAt?: Date | null;
}

export interface ScopedData {
  workspace: {
    get(): Promise<Workspace>;
    update(changes: { name?: string }): Promise<Workspace>;
  };
  members: {
    list(filter?: MemberFilter): Promise<Membership[]>;
    get(id: string): Promise<Membership>;
    create(member: NewMember): Promise<Membership>;
    /** Returns how many were created. */
    createMany(members: NewMember[]): Promise<number>;
    update(id: string, changes: MemberChanges): Promise<Membership>;
    delete(id: string): Promise<void>;
  };
}

export interface WorkspaceData extends ScopedData {
  /** Runs `fn` atomically with the same workspace scope. */
  transaction<T>(fn: (data: ScopedData) => Promise<T>): Promise<T>;
}

type GuardedClient = ReturnType<typeof withTenantGuard>;
type Delegates = Pick<GuardedClient, "workspace" | "membership">;

// Postgres text cannot hold NUL, so such a string can never name a record.
function isUsableId(id: unknown): id is string {
  return typeof id === "string" && id !== "" && !id.includes("\0");
}

// Prisma drops `undefined` from a filter, which would silently widen the query.
function requireId(id: unknown): string {
  if (!isUsableId(id)) throw new NotFoundError();
  return id;
}

function hasCode(error: unknown, ...codes: string[]): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    codes.includes(error.code)
  );
}

async function orNotFound<T>(query: PromiseLike<T | null>): Promise<T> {
  try {
    const result = await query;
    if (result === null) throw new NotFoundError();
    return result;
  } catch (error) {
    if (hasCode(error, "P2025")) throw new NotFoundError();
    throw error;
  }
}

// Unique and foreign key violations would reveal which users exist elsewhere.
async function orNotAdded<T>(query: PromiseLike<T>): Promise<T> {
  try {
    return await query;
  } catch (error) {
    if (hasCode(error, "P2002", "P2003")) throw new MemberNotAddedError();
    throw error;
  }
}

function scopedData(db: Delegates, workspaceId: string): ScopedData {
  // Fields are picked one by one, and workspaceId always comes last.
  const newRow = ({ userId, role }: NewMember) => ({
    userId: requireId(userId),
    role,
    workspaceId,
  });

  return {
    workspace: {
      get: () =>
        orNotFound(db.workspace.findUnique({ where: { id: workspaceId } })),
      update: ({ name }) =>
        orNotFound(
          db.workspace.update({ where: { id: workspaceId }, data: { name } }),
        ),
    },
    members: {
      async list(filter = {}) {
        if (Object.hasOwn(filter, "userId")) requireId(filter.userId);
        return db.membership.findMany({
          where: { AND: [filter], workspaceId },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        });
      },
      async get(id) {
        return orNotFound(
          db.membership.findUnique({
            where: { id: requireId(id), workspaceId },
          }),
        );
      },
      async create(member) {
        return orNotAdded(db.membership.create({ data: newRow(member) }));
      },
      async createMany(members) {
        // Not `members.map`: that would let the argument supply its own rows.
        if (!Array.isArray(members)) {
          throw new TypeError("createMany needs an array of members.");
        }
        const { count } = await orNotAdded(
          db.membership.createMany({ data: Array.from(members, newRow) }),
        );
        return count;
      },
      async update(id, { role, deactivatedAt }) {
        return orNotFound(
          db.membership.update({
            where: { id: requireId(id), workspaceId },
            data: { role, deactivatedAt, workspaceId },
          }),
        );
      },
      async delete(id) {
        await orNotFound(
          db.membership.delete({ where: { id: requireId(id), workspaceId } }),
        );
      },
    },
  };
}

export function forWorkspace(
  ctx: WorkspaceContext,
  client?: PrismaClient,
): WorkspaceData {
  const workspaceId: unknown = ctx?.workspaceId;
  if (!isUsableId(workspaceId) || workspaceId.trim() === "") {
    throw new MissingWorkspaceContextError();
  }
  const db = withTenantGuard(client ?? defaultDbClient());

  return {
    ...scopedData(db, workspaceId),
    // The transaction client of an extended client keeps the extension.
    transaction: (fn) =>
      db.$transaction((tx) => fn(scopedData(tx, workspaceId))),
  };
}
