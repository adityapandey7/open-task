// Storage for Auth.js. It lives here because only identity may reach the
// unscoped client; the configuration that uses it is in src/server/auth.
import type { Adapter } from "@auth/core/adapters";
import { PrismaAdapter } from "@auth/prisma-adapter";
import type { PrismaClient } from "../../generated/prisma/client";

export function createAuthAdapter(db: PrismaClient): Adapter {
  // The adapter is typed against "@prisma/client"; ours is generated elsewhere.
  const base = PrismaAdapter(db as unknown as Parameters<typeof PrismaAdapter>[0]);
  return {
    ...base,

    // Signing in never creates an account. Auth.js would otherwise create one
    // for any address that holds a valid token.
    async createUser() {
      throw new Error("Accounts are not created by signing in.");
    },

    // The default deletes the row. Marking it instead keeps "already used"
    // apart from "unknown". One conditional UPDATE: only one caller can win.
    async useVerificationToken({ identifier, token }) {
      if (!token) return null;
      const [used] = await db.verificationToken.updateManyAndReturn({
        where: { token, identifier: identifier || undefined, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      if (!used) return null;
      return {
        identifier: used.identifier,
        token: used.token,
        expires: used.expires,
      };
    },

    // The default throws when the session is already gone, which would break
    // signing in or out with a stale cookie.
    async deleteSession(sessionToken) {
      if (!sessionToken) return;
      await db.session.deleteMany({ where: { sessionToken } });
    },
  };
}

/** Runs `fn` in one transaction; throwing from it undoes everything. */
export function inTransaction<T>(
  db: PrismaClient,
  fn: (tx: PrismaClient) => Promise<T>,
): Promise<T> {
  return db.$transaction((tx) => fn(tx as unknown as PrismaClient));
}
