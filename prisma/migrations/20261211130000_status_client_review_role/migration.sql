-- AlterEnum
-- A new enum value cannot be used in the transaction that adds it, so the
-- backfill is the next migration.
ALTER TYPE "StatusRole" ADD VALUE 'CLIENT_REVIEW';
