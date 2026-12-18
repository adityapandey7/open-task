-- E09 S71: the Admin notice and notification for "a template turned Advanced mode on".
-- AlterEnum
ALTER TYPE "NotificationEvent" ADD VALUE IF NOT EXISTS 'TEMPLATE_MODE';

-- CreateTable
CREATE TABLE "mode_notices" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "membership_id" TEXT NOT NULL,
    "template_id" TEXT NOT NULL,
    "template_name" TEXT NOT NULL,
    "field_count" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dismissed_at" TIMESTAMPTZ(3),

    CONSTRAINT "mode_notices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "mode_notices_workspace_id_id_key" ON "mode_notices"("workspace_id", "id");

-- CreateIndex
CREATE INDEX "mode_notices_workspace_id_membership_id_created_at_idx" ON "mode_notices"("workspace_id", "membership_id", "created_at");

-- AddForeignKey
ALTER TABLE "mode_notices" ADD CONSTRAINT "mode_notices_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mode_notices" ADD CONSTRAINT "mode_notices_workspace_id_membership_id_fkey" FOREIGN KEY ("workspace_id", "membership_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A notification is about a task, a rule (a skipped recurring day) or, for a
-- template notice, the workspace. The event is compared as text because a new
-- enum value cannot be used in the transaction that adds it.
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_task_or_rule_check";
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_task_or_rule_check" CHECK ("task_id" IS NOT NULL OR "recurrence_rule_id" IS NOT NULL OR "event"::text = 'TEMPLATE_MODE');
