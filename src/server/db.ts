import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";

/**
 * The only place a Prisma client is constructed.
 * Callers own the client and should `$disconnect()` it when they are done.
 */
export function createDbClient(
  connectionString: string | undefined = process.env.DATABASE_URL,
): PrismaClient {
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env.");
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

// Kept on globalThis so that dev-server reloads do not open a pool each time.
const shared = globalThis as { openTaskDb?: PrismaClient };

/**
 * The app's shared client, created on first use so that builds need no database.
 * It is NOT tenant-scoped: tenant data goes through `forWorkspace`.
 */
export function defaultDbClient(): PrismaClient {
  return (shared.openTaskDb ??= createDbClient());
}
