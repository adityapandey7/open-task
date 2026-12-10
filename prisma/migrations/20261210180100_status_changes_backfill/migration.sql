-- Existing workspaces: the default "Changes requested" status becomes the one a
-- manager's "Request changes" moves a task to. Matched by name here once, never
-- in application code. A workspace that renamed or removed it has no such
-- status until an Admin adds one.
UPDATE "task_statuses"
SET "role" = 'CHANGES'
WHERE "name" = 'Changes requested' AND "category" = 'WAITING' AND "role" IS NULL;
