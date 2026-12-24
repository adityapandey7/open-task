-- E11 S145: a workspace that is to be deleted, and afterwards that it was. The
-- workspace is not a foreign key: this row is what stays of it.

-- CreateTable
CREATE TABLE "workspace_deletions" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "planned_by_id" TEXT,
    "planned_at" TIMESTAMPTZ(3) NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "reminded_at" TIMESTAMPTZ(3),
    "deleted_at" TIMESTAMPTZ(3),
    "files_left" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "workspace_deletions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "workspace_deletions_workspace_id_key" ON "workspace_deletions"("workspace_id");

-- Not in the Prisma schema, which cannot express them: nothing is deleted before
-- its time or without the reminder, and nobody is named afterwards.
ALTER TABLE "workspace_deletions" ADD CONSTRAINT "workspace_deletions_deleted_check"
  CHECK ("deleted_at" IS NULL
         OR ("reminded_at" IS NOT NULL AND "deleted_at" >= "due_at" AND "planned_by_id" IS NULL));
ALTER TABLE "workspace_deletions" ADD CONSTRAINT "workspace_deletions_planned_check"
  CHECK ("deleted_at" IS NOT NULL OR "planned_by_id" IS NOT NULL);

-- The activity log stays append-only. A second exception, beside the redaction of
-- an erasure (E11 S93, unchanged below): the entries of one workspace may be deleted
-- in the transaction that names it in opentask.workspace_deletion, and only if its
-- deletion is planned and it has had its reminder. TRUNCATE is still refused.
CREATE OR REPLACE FUNCTION "activity_entries_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('opentask.workspace_deletion', true) = OLD."workspace_id"
       AND EXISTS (
         SELECT 1 FROM "workspace_deletions"
          WHERE "workspace_id" = OLD."workspace_id" AND "reminded_at" IS NOT NULL
       )
    THEN
      RETURN OLD;
    END IF;
  ELSIF TG_OP = 'UPDATE'
     AND current_setting('opentask.erasure', true) = 'on'
     AND NEW."id" = OLD."id"
     AND NEW."workspace_id" = OLD."workspace_id"
     AND NEW."entity_type" = OLD."entity_type"
     AND NEW."entity_id" = OLD."entity_id"
     AND NEW."actor_id" = OLD."actor_id"
     AND NEW."field" = OLD."field"
     AND NEW."source" = OLD."source"
     AND NEW."created_at" = OLD."created_at"
     AND NEW."sequence" = OLD."sequence"
     AND NEW."source_message_id" IS NOT DISTINCT FROM OLD."source_message_id"
     AND (NEW."old_value" IS NOT DISTINCT FROM OLD."old_value"
          OR (OLD."old_value" IS NOT NULL AND NEW."old_value" = '[Removed on request]'))
     AND (NEW."new_value" IS NOT DISTINCT FROM OLD."new_value"
          OR (OLD."new_value" IS NOT NULL AND NEW."new_value" = '[Removed on request]'))
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'activity_entries is append-only';
END;
$$;

-- Before a task or a received email is deleted, the database looks for rows that
-- point at it. Without these, a large workspace would take many minutes. Partial,
-- so also not in the Prisma schema.
CREATE INDEX "notifications_task_idx" ON "notifications"("workspace_id", "task_id") WHERE "task_id" IS NOT NULL;
CREATE INDEX "import_rows_task_idx" ON "import_rows"("workspace_id", "task_id") WHERE "task_id" IS NOT NULL;
CREATE INDEX "inbound_messages_task_idx" ON "inbound_messages"("workspace_id", "task_id") WHERE "task_id" IS NOT NULL;
CREATE INDEX "recurrence_runs_task_idx" ON "recurrence_runs"("workspace_id", "task_id") WHERE "task_id" IS NOT NULL;
CREATE INDEX "activity_entries_source_message_idx" ON "activity_entries"("workspace_id", "source_message_id") WHERE "source_message_id" IS NOT NULL;
CREATE INDEX "deliverables_source_message_idx" ON "deliverables"("workspace_id", "source_message_id") WHERE "source_message_id" IS NOT NULL;
