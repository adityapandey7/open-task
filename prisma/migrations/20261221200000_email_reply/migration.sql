-- E10 S85: a reply to a notification email updates a task. A reported "Done"
-- is a flag on the task (a person confirms it, S86); a change made from an email
-- points at the message; a notification records the headers and Message-ID it
-- went out with.

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN "reported_done_at" TIMESTAMPTZ(3),
ADD COLUMN "reported_done_by_id" TEXT;

-- The time and the person are set together or not at all.
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_reported_done_both" CHECK (("reported_done_at" IS NULL) = ("reported_done_by_id" IS NULL));

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspace_id_reported_done_by_id_fkey" FOREIGN KEY ("workspace_id", "reported_done_by_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable (the append-only trigger only refuses UPDATE and DELETE)
ALTER TABLE "activity_entries" ADD COLUMN "source_message_id" TEXT;

-- AddForeignKey
ALTER TABLE "activity_entries" ADD CONSTRAINT "activity_entries_workspace_id_source_message_id_fkey" FOREIGN KEY ("workspace_id", "source_message_id") REFERENCES "inbound_messages"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "outbound_emails" ADD COLUMN "headers" JSONB,
ADD COLUMN "message_id" TEXT,
ADD COLUMN "task_id" TEXT;

-- CreateIndex
CREATE INDEX "outbound_emails_workspace_id_message_id_idx" ON "outbound_emails"("workspace_id", "message_id");
