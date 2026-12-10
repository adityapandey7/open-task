-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'CHANGES_REQUESTED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "DecisionChannel" AS ENUM ('PORTAL', 'TOKEN');

-- DropIndex
DROP INDEX "deliverables_workspace_id_task_id_key";

-- AlterTable
ALTER TABLE "deliverables" ADD COLUMN     "shared_at" TIMESTAMPTZ(3),
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- A deliverable that is on a Shared task was already open to the client's
-- people: it counts as shared from when it was attached.
UPDATE "deliverables" SET "shared_at" = "created_at"
WHERE "task_id" IN (SELECT "id" FROM "tasks" WHERE "visibility" = 'SHARED');

-- CreateTable
CREATE TABLE "approvals" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "deliverable_id" TEXT NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" TEXT NOT NULL,
    "requested_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by_id" TEXT,
    "decided_at" TIMESTAMPTZ(3),
    "decided_via" "DecisionChannel",
    "note" TEXT,
    "superseded_by_version" INTEGER,

    CONSTRAINT "approvals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "approvals_workspace_id_task_id_idx" ON "approvals"("workspace_id", "task_id");

-- CreateIndex
CREATE INDEX "approvals_workspace_id_deliverable_id_idx" ON "approvals"("workspace_id", "deliverable_id");

-- CreateIndex
CREATE UNIQUE INDEX "deliverables_workspace_id_task_id_version_key" ON "deliverables"("workspace_id", "task_id", "version");

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_workspace_id_task_id_fkey" FOREIGN KEY ("workspace_id", "task_id") REFERENCES "tasks"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_workspace_id_deliverable_id_fkey" FOREIGN KEY ("workspace_id", "deliverable_id") REFERENCES "deliverables"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_workspace_id_requested_by_id_fkey" FOREIGN KEY ("workspace_id", "requested_by_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_workspace_id_decided_by_id_fkey" FOREIGN KEY ("workspace_id", "decided_by_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Not expressible in the Prisma schema.
ALTER TABLE "deliverables" ADD CONSTRAINT "deliverables_version_positive" CHECK ("version" >= 1);

-- At most one request waits for a decision on each task.
CREATE UNIQUE INDEX "approvals_one_pending" ON "approvals"("workspace_id", "task_id") WHERE "status" = 'PENDING';

-- A decision names who made it, when and how; a request without one names none.
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_decision_recorded" CHECK (
  CASE "status"
    WHEN 'PENDING' THEN "decided_by_id" IS NULL AND "decided_at" IS NULL
      AND "decided_via" IS NULL AND "note" IS NULL AND "superseded_by_version" IS NULL
    WHEN 'SUPERSEDED' THEN "decided_by_id" IS NULL AND "decided_at" IS NULL
      AND "decided_via" IS NULL AND "note" IS NULL
    WHEN 'APPROVED' THEN "decided_by_id" IS NOT NULL AND "decided_at" IS NOT NULL
      AND "decided_via" IS NOT NULL AND "superseded_by_version" IS NULL
    ELSE "decided_by_id" IS NOT NULL AND "decided_at" IS NOT NULL
      AND "decided_via" IS NOT NULL AND "superseded_by_version" IS NULL
      AND "note" IS NOT NULL AND char_length(btrim("note")) > 0
  END
);
