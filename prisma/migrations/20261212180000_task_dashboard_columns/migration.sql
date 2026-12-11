-- E06 / S121 (M1): the two task columns the dashboard filters and counts by,
-- and the indexes its filters use.

-- CreateEnum
CREATE TYPE "TaskApprovalState" AS ENUM ('NONE', 'PENDING', 'APPROVED', 'CHANGES_REQUESTED');

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "approval_state" "TaskApprovalState" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "status_changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Backfill: the best we know of when a task got its status is when it was
-- last updated.
UPDATE "tasks" SET "status_changed_at" = "updated_at";

-- Backfill: the latest approval that was not superseded.
UPDATE "tasks" t SET "approval_state" = (
  SELECT a."status"::text::"TaskApprovalState"
  FROM "approvals" a
  WHERE a."workspace_id" = t."workspace_id"
    AND a."task_id" = t."id"
    AND a."status" <> 'SUPERSEDED'
  ORDER BY a."requested_at" DESC, a."id" DESC
  LIMIT 1
)
WHERE EXISTS (
  SELECT 1 FROM "approvals" a
  WHERE a."workspace_id" = t."workspace_id"
    AND a."task_id" = t."id"
    AND a."status" <> 'SUPERSEDED'
);

-- CreateIndex
CREATE INDEX "tasks_workspace_id_project_id_idx" ON "tasks"("workspace_id", "project_id");

-- CreateIndex
CREATE INDEX "tasks_workspace_id_assigned_by_id_idx" ON "tasks"("workspace_id", "assigned_by_id");

-- CreateIndex
CREATE INDEX "tasks_workspace_id_approval_state_idx" ON "tasks"("workspace_id", "approval_state");

-- CreateIndex
CREATE INDEX "tasks_workspace_id_status_id_due_date_idx" ON "tasks"("workspace_id", "status_id", "due_date");

-- statusChangedAt moves whenever status_id does, whichever code path changed
-- it (an edit, a status removal moving its tasks, a send for review). A value
-- written together with the status is kept, so that a test can back-date one.
CREATE FUNCTION "tasks_stamp_status_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status_id" IS DISTINCT FROM OLD."status_id"
     AND NEW."status_changed_at" IS NOT DISTINCT FROM OLD."status_changed_at" THEN
    NEW."status_changed_at" := now();
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "tasks_status_changed" BEFORE UPDATE OF "status_id" ON "tasks"
  FOR EACH ROW EXECUTE FUNCTION "tasks_stamp_status_change"();

-- approval_state is the latest approval of the task that was not superseded,
-- recomputed whenever an approval is sent (insert), decided, withdrawn or
-- superseded (status update). Withdrawn requests are SUPERSEDED, so they drop
-- out and the task falls back to its previous approval, or NONE.
CREATE FUNCTION "tasks_sync_approval_state"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  w text;
  t text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    w := OLD."workspace_id";
    t := OLD."task_id";
  ELSE
    w := NEW."workspace_id";
    t := NEW."task_id";
  END IF;
  UPDATE "tasks" SET "approval_state" = COALESCE((
    SELECT a."status"::text::"TaskApprovalState"
    FROM "approvals" a
    WHERE a."workspace_id" = w AND a."task_id" = t AND a."status" <> 'SUPERSEDED'
    ORDER BY a."requested_at" DESC, a."id" DESC
    LIMIT 1
  ), 'NONE')
  WHERE "workspace_id" = w AND "id" = t;
  RETURN NULL;
END
$$;

CREATE TRIGGER "approvals_sync_task_state"
  AFTER INSERT OR DELETE OR UPDATE OF "status" ON "approvals"
  FOR EACH ROW EXECUTE FUNCTION "tasks_sync_approval_state"();
