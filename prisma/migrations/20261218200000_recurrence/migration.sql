-- CreateEnum
CREATE TYPE "RecurrenceFreq" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');

-- CreateEnum
CREATE TYPE "RecurrenceRunKind" AS ENUM ('CREATED', 'CAUGHT_UP', 'SKIPPED');

-- AlterEnum
ALTER TYPE "NotificationEvent" ADD VALUE 'RECURRENCE_SKIPPED';

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "recurrence_rule_id" TEXT,
ALTER COLUMN "task_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "occurrence_date" DATE,
ADD COLUMN     "recurrence_rule_id" TEXT;

-- CreateTable
CREATE TABLE "recurrence_rules" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "client_id" TEXT NOT NULL,
    "project_id" TEXT,
    "priority" "Priority" NOT NULL DEFAULT 'MEDIUM',
    "visibility" "Visibility" NOT NULL DEFAULT 'INTERNAL',
    "owner_id" TEXT NOT NULL,
    "created_by_id" TEXT NOT NULL,
    "freq" "RecurrenceFreq" NOT NULL,
    "interval" INTEGER NOT NULL DEFAULT 1,
    "weekdays" INTEGER[],
    "day_of_month" INTEGER,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "stopped_at" TIMESTAMPTZ(3),
    "stopped_by_id" TEXT,
    "due_offset_days" INTEGER NOT NULL DEFAULT 0,
    "checklist" TEXT[],
    "next_occurrence" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "recurrence_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recurrence_runs" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "rule_id" TEXT NOT NULL,
    "run_day" DATE NOT NULL,
    "kind" "RecurrenceRunKind" NOT NULL,
    "retry" BOOLEAN NOT NULL DEFAULT false,
    "occurrence_date" DATE,
    "task_id" TEXT,
    "owner_name" TEXT,
    "skipped_count" INTEGER NOT NULL DEFAULT 0,
    "skipped_dates" DATE[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recurrence_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "recurrence_rules_workspace_id_next_occurrence_idx" ON "recurrence_rules"("workspace_id", "next_occurrence");

-- CreateIndex
CREATE UNIQUE INDEX "recurrence_rules_workspace_id_id_key" ON "recurrence_rules"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "recurrence_runs_workspace_id_id_key" ON "recurrence_runs"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "recurrence_runs_workspace_id_rule_id_run_day_key" ON "recurrence_runs"("workspace_id", "rule_id", "run_day");

-- CreateIndex
CREATE UNIQUE INDEX "tasks_workspace_id_recurrence_rule_id_occurrence_date_key" ON "tasks"("workspace_id", "recurrence_rule_id", "occurrence_date");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspace_id_recurrence_rule_id_fkey" FOREIGN KEY ("workspace_id", "recurrence_rule_id") REFERENCES "recurrence_rules"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_workspace_id_recurrence_rule_id_fkey" FOREIGN KEY ("workspace_id", "recurrence_rule_id") REFERENCES "recurrence_rules"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurrence_rules" ADD CONSTRAINT "recurrence_rules_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurrence_rules" ADD CONSTRAINT "recurrence_rules_workspace_id_client_id_fkey" FOREIGN KEY ("workspace_id", "client_id") REFERENCES "client_companies"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurrence_rules" ADD CONSTRAINT "recurrence_rules_workspace_id_client_id_project_id_fkey" FOREIGN KEY ("workspace_id", "client_id", "project_id") REFERENCES "projects"("workspace_id", "client_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurrence_rules" ADD CONSTRAINT "recurrence_rules_workspace_id_owner_id_fkey" FOREIGN KEY ("workspace_id", "owner_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurrence_rules" ADD CONSTRAINT "recurrence_rules_workspace_id_created_by_id_fkey" FOREIGN KEY ("workspace_id", "created_by_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurrence_rules" ADD CONSTRAINT "recurrence_rules_workspace_id_stopped_by_id_fkey" FOREIGN KEY ("workspace_id", "stopped_by_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurrence_runs" ADD CONSTRAINT "recurrence_runs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurrence_runs" ADD CONSTRAINT "recurrence_runs_workspace_id_rule_id_fkey" FOREIGN KEY ("workspace_id", "rule_id") REFERENCES "recurrence_rules"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurrence_runs" ADD CONSTRAINT "recurrence_runs_workspace_id_task_id_fkey" FOREIGN KEY ("workspace_id", "task_id") REFERENCES "tasks"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A notification is about a task, or (a skipped recurring day) about a rule.
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_task_or_rule_check" CHECK ("task_id" IS NOT NULL OR "recurrence_rule_id" IS NOT NULL);

-- A rule's numbers stay in range whoever writes them.
ALTER TABLE "recurrence_rules" ADD CONSTRAINT "recurrence_rules_interval_check" CHECK ("interval" BETWEEN 1 AND 99);
ALTER TABLE "recurrence_rules" ADD CONSTRAINT "recurrence_rules_day_of_month_check" CHECK ("day_of_month" IS NULL OR "day_of_month" BETWEEN 1 AND 31);
ALTER TABLE "recurrence_rules" ADD CONSTRAINT "recurrence_rules_due_offset_check" CHECK ("due_offset_days" BETWEEN 0 AND 365);
