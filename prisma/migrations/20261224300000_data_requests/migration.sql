-- E11 S93: personal data requests. An Admin fulfils a person's request to see
-- (access copy) or to erase their personal data. DataRequest is the audit
-- record: it names the person by id and role only. users.erased_at marks an
-- erased person. The activity log stays append-only, except that inside an
-- erasure transaction the text of an entry the person wrote may be replaced.
-- consent_records is NOT touched: it is append-only evidence and holds only a user id.

-- CreateEnum
CREATE TYPE "DataRequestKind" AS ENUM ('ACCESS', 'ERASURE');

-- CreateEnum
CREATE TYPE "DataRequestStatus" AS ENUM ('PREPARING', 'READY', 'DONE', 'FAILED', 'EXPIRED');

-- AlterTable
ALTER TABLE "users" ADD COLUMN "erased_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "data_requests" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "kind" "DataRequestKind" NOT NULL,
    "status" "DataRequestStatus" NOT NULL DEFAULT 'PREPARING',
    "requested_by_id" TEXT NOT NULL,
    "subject_membership_id" TEXT,
    "subject_invitation_id" TEXT,
    "subject_role" "Role" NOT NULL,
    "step" TEXT NOT NULL DEFAULT 'gathering',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "file_name" TEXT,
    "size" INTEGER,
    "storage_key" TEXT,
    "table_count" INTEGER,
    "record_count" INTEGER,
    "failure" TEXT,
    "summary" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "finished_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),

    CONSTRAINT "data_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "data_requests_storage_key_key" ON "data_requests"("storage_key");

-- CreateIndex
CREATE INDEX "data_requests_workspace_id_created_at_idx" ON "data_requests"("workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "data_requests_workspace_id_subject_membership_id_idx" ON "data_requests"("workspace_id", "subject_membership_id");

-- CreateIndex
CREATE UNIQUE INDEX "data_requests_workspace_id_id_key" ON "data_requests"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "data_requests_workspace_id_number_key" ON "data_requests"("workspace_id", "number");

-- AddForeignKey
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_workspace_id_requested_by_id_fkey" FOREIGN KEY ("workspace_id", "requested_by_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_workspace_id_subject_membership_id_fkey" FOREIGN KEY ("workspace_id", "subject_membership_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Exactly one person: a membership or an invitation.
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_one_subject_check"
  CHECK (("subject_membership_id" IS NULL) <> ("subject_invitation_id" IS NULL));
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_number_check" CHECK ("number" >= 1);
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_progress_check" CHECK ("progress" BETWEEN 0 AND 100);
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_step_check"
  CHECK ("step" IN ('gathering', 'writing', 'packing'));
-- Only an access copy has a file; only an erasure has a summary and is DONE.
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_kind_status_check"
  CHECK (
    ("kind" = 'ACCESS' AND "status" <> 'DONE' AND "summary" IS NULL)
    OR ("kind" = 'ERASURE' AND "status" IN ('PREPARING', 'DONE', 'FAILED')
        AND "storage_key" IS NULL AND "file_name" IS NULL)
  );
-- A READY access copy has its file, its size, its counts and the time its link ends.
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_ready_check"
  CHECK (
    "status" <> 'READY'
    OR ("storage_key" IS NOT NULL AND "file_name" IS NOT NULL AND "size" IS NOT NULL
        AND "table_count" IS NOT NULL AND "record_count" IS NOT NULL
        AND "expires_at" IS NOT NULL)
  );
-- A DONE erasure has its summary.
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_done_check"
  CHECK ("status" <> 'DONE' OR "summary" IS NOT NULL);
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_failure_check"
  CHECK ("failure" IS NULL OR "failure" IN ('account', 'comments', 'records', 'other'));

-- The activity log stays append-only. The one exception: inside an erasure
-- transaction (which sets opentask.erasure for that transaction only), an entry's
-- old_value or new_value may be replaced by the removal marker, and nothing else
-- about the entry may change. DELETE and TRUNCATE are still refused.
CREATE OR REPLACE FUNCTION "activity_entries_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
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
