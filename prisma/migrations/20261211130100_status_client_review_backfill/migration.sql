-- AlterTable
ALTER TABLE "approvals" ADD COLUMN     "status_before_id" TEXT;

-- Existing workspaces: the default "Waiting for client" status becomes the one
-- "Send to client" moves a task to. Matched by name here once, never in
-- application code. A workspace that renamed or removed it has no such status
-- until an Admin gives one the role.
UPDATE "task_statuses"
SET "role" = 'CLIENT_REVIEW'
WHERE "name" = 'Waiting for client' AND "category" = 'WAITING' AND "role" IS NULL;
