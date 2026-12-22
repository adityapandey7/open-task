-- E11 S91: an Admin's export of everything in a workspace. One row for each
-- export; the zip itself is in file storage under storage_key until expires_at.
-- CreateEnum
CREATE TYPE "WorkspaceExportStatus" AS ENUM ('PREPARING', 'READY', 'FAILED', 'EXPIRED');

-- CreateTable
CREATE TABLE "workspace_exports" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "requested_by_id" TEXT NOT NULL,
    "status" "WorkspaceExportStatus" NOT NULL DEFAULT 'PREPARING',
    "step" TEXT NOT NULL DEFAULT 'records',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "files_done" INTEGER NOT NULL DEFAULT 0,
    "files_total" INTEGER NOT NULL DEFAULT 0,
    "file_name" TEXT,
    "size" INTEGER,
    "storage_key" TEXT,
    "table_count" INTEGER,
    "record_count" INTEGER,
    "file_count" INTEGER,
    "failure" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "finished_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),

    CONSTRAINT "workspace_exports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "workspace_exports_storage_key_key" ON "workspace_exports"("storage_key");

-- CreateIndex
CREATE INDEX "workspace_exports_workspace_id_created_at_idx" ON "workspace_exports"("workspace_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "workspace_exports_workspace_id_id_key" ON "workspace_exports"("workspace_id", "id");

-- AddForeignKey
ALTER TABLE "workspace_exports" ADD CONSTRAINT "workspace_exports_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_exports" ADD CONSTRAINT "workspace_exports_workspace_id_requested_by_id_fkey" FOREIGN KEY ("workspace_id", "requested_by_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One live export for each workspace: whatever is being built or waiting to be
-- downloaded. A request replaces a READY one in the same transaction.
CREATE UNIQUE INDEX "workspace_exports_one_live" ON "workspace_exports"("workspace_id")
  WHERE "status" IN ('PREPARING', 'READY');

-- A READY export has its file, its size, its counts and the time its link ends.
ALTER TABLE "workspace_exports" ADD CONSTRAINT "workspace_exports_ready_check"
  CHECK (
    "status" <> 'READY'
    OR ("storage_key" IS NOT NULL AND "file_name" IS NOT NULL AND "size" IS NOT NULL
        AND "table_count" IS NOT NULL AND "record_count" IS NOT NULL
        AND "file_count" IS NOT NULL AND "expires_at" IS NOT NULL)
  );
ALTER TABLE "workspace_exports" ADD CONSTRAINT "workspace_exports_step_check"
  CHECK ("step" IN ('records', 'files', 'packing'));
ALTER TABLE "workspace_exports" ADD CONSTRAINT "workspace_exports_failure_check"
  CHECK ("failure" IS NULL OR "failure" IN ('files', 'other'));
ALTER TABLE "workspace_exports" ADD CONSTRAINT "workspace_exports_progress_check"
  CHECK ("progress" BETWEEN 0 AND 100 AND "files_done" >= 0 AND "files_total" >= 0);
