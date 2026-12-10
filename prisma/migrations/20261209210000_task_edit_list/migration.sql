-- Lost-update protection for edits (S16).
ALTER TABLE "tasks" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;

-- The task list (S17): one page by due date, undated last in both directions.
DROP INDEX "tasks_workspace_id_owner_id_idx";
DROP INDEX "tasks_workspace_id_due_date_idx";
CREATE INDEX "tasks_workspace_id_owner_id_due_date_number_idx" ON "tasks"("workspace_id", "owner_id", "due_date", "number");
CREATE INDEX "tasks_workspace_id_due_date_number_idx" ON "tasks"("workspace_id", "due_date", "number");
-- NULLS LAST is not expressible in the Prisma schema.
CREATE INDEX "tasks_workspace_id_due_date_latest_idx" ON "tasks"("workspace_id", "due_date" DESC NULLS LAST, "number" DESC);
