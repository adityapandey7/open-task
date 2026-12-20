-- E09 S76: running an import. A row may now also be FAILED (it could not be
-- made into a task for a reason of its own) or ALREADY (an earlier import of the
-- same file made its task; task_id points at it). The batch remembers who saved
-- the mapping, who started the run (whose rights it runs under), when it ran,
-- how many times it was started (part of the key of its jobs) and why it stopped
-- by itself.
ALTER TYPE "ImportRowStatus" ADD VALUE 'FAILED';
ALTER TYPE "ImportRowStatus" ADD VALUE 'ALREADY';

ALTER TABLE "import_batches" ADD COLUMN "mapped_by_id" TEXT,
ADD COLUMN "started_by_id" TEXT,
ADD COLUMN "started_at" TIMESTAMPTZ(3),
ADD COLUMN "finished_at" TIMESTAMPTZ(3),
ADD COLUMN "run_no" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "stopped_reason" TEXT;

-- A run stops by itself for one of two reasons, or not at all.
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_stopped_reason_check"
  CHECK ("stopped_reason" IS NULL OR "stopped_reason" IN ('role', 'deactivated'));
