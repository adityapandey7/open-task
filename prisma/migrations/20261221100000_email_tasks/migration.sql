-- E10 S82: a message that created a task keeps its sender as written and what
-- became of its attachments.

-- AlterTable
ALTER TABLE "inbound_messages" ADD COLUMN "sender" TEXT,
ADD COLUMN "attachment_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "skipped_files" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- A task is created from at most one message (Prisma cannot say a partial index).
CREATE UNIQUE INDEX "inbound_messages_one_created_per_task" ON "inbound_messages"("workspace_id", "task_id") WHERE "outcome" = 'CREATED';
