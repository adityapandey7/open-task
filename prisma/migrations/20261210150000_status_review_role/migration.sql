-- CreateEnum
CREATE TYPE "StatusRole" AS ENUM ('REVIEW');

-- AlterTable
ALTER TABLE "task_statuses" ADD COLUMN     "role" "StatusRole";

-- Existing workspaces: the default "Under review" status becomes the review
-- status. Matched by name here once, never in application code. A workspace
-- that renamed or removed it has no review status until an Admin adds one.
UPDATE "task_statuses"
SET "role" = 'REVIEW'
WHERE "name" = 'Under review' AND "category" = 'ACTIVE';
