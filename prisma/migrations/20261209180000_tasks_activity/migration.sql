-- CreateEnum
CREATE TYPE "StatusCategory" AS ENUM ('NOT_STARTED', 'ACTIVE', 'WAITING', 'PARKED', 'DONE');

-- CreateEnum
CREATE TYPE "Priority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "Visibility" AS ENUM ('INTERNAL', 'SHARED');

-- CreateEnum
CREATE TYPE "ChangeSource" AS ENUM ('APP', 'IMPORT', 'EMAIL', 'WHATSAPP');

-- AlterTable
ALTER TABLE "workspaces" ADD COLUMN     "last_task_number" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "task_statuses" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" CITEXT NOT NULL,
    "category" "StatusCategory" NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "task_statuses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tasks" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "client_id" TEXT,
    "project_id" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "owner_id" TEXT NOT NULL,
    "assigned_by_id" TEXT NOT NULL,
    "status_id" TEXT NOT NULL,
    "priority" "Priority" NOT NULL DEFAULT 'MEDIUM',
    "visibility" "Visibility" NOT NULL DEFAULT 'INTERNAL',
    "start_date" DATE,
    "due_date" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_entries" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "old_value" TEXT,
    "new_value" TEXT,
    "source" "ChangeSource" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sequence" SERIAL NOT NULL,

    CONSTRAINT "activity_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "task_statuses_workspace_id_id_key" ON "task_statuses"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "task_statuses_workspace_id_name_key" ON "task_statuses"("workspace_id", "name");

-- CreateIndex
CREATE INDEX "tasks_workspace_id_owner_id_idx" ON "tasks"("workspace_id", "owner_id");

-- CreateIndex
CREATE INDEX "tasks_workspace_id_client_id_idx" ON "tasks"("workspace_id", "client_id");

-- CreateIndex
CREATE INDEX "tasks_workspace_id_status_id_idx" ON "tasks"("workspace_id", "status_id");

-- CreateIndex
CREATE INDEX "tasks_workspace_id_due_date_idx" ON "tasks"("workspace_id", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "tasks_workspace_id_id_key" ON "tasks"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tasks_workspace_id_number_key" ON "tasks"("workspace_id", "number");

-- CreateIndex
CREATE INDEX "activity_entries_workspace_id_entity_type_entity_id_created_idx" ON "activity_entries"("workspace_id", "entity_type", "entity_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "activity_entries_workspace_id_id_key" ON "activity_entries"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "projects_workspace_id_client_id_id_key" ON "projects"("workspace_id", "client_id", "id");

-- AddForeignKey
ALTER TABLE "task_statuses" ADD CONSTRAINT "task_statuses_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspace_id_client_id_fkey" FOREIGN KEY ("workspace_id", "client_id") REFERENCES "client_companies"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspace_id_client_id_project_id_fkey" FOREIGN KEY ("workspace_id", "client_id", "project_id") REFERENCES "projects"("workspace_id", "client_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspace_id_owner_id_fkey" FOREIGN KEY ("workspace_id", "owner_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspace_id_assigned_by_id_fkey" FOREIGN KEY ("workspace_id", "assigned_by_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspace_id_status_id_fkey" FOREIGN KEY ("workspace_id", "status_id") REFERENCES "task_statuses"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_entries" ADD CONSTRAINT "activity_entries_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_entries" ADD CONSTRAINT "activity_entries_workspace_id_actor_id_fkey" FOREIGN KEY ("workspace_id", "actor_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Not expressible in the Prisma schema.
ALTER TABLE "task_statuses" ADD CONSTRAINT "task_statuses_name_usable" CHECK ("name"::text = btrim("name"::text) AND char_length("name"::text) BETWEEN 1 AND 100);
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_number_positive" CHECK ("number" > 0);
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_title_usable" CHECK ("title" = btrim("title") AND char_length("title") BETWEEN 1 AND 200);
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_description_length" CHECK (char_length("description") <= 10000);
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_project_needs_client" CHECK ("project_id" IS NULL OR "client_id" IS NOT NULL);
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_shared_needs_client" CHECK ("visibility" = 'INTERNAL' OR "client_id" IS NOT NULL);
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_dates_in_order" CHECK ("start_date" IS NULL OR "due_date" IS NULL OR "due_date" >= "start_date");

-- The activity log is append-only. Erasure requests (S93) will have to replace
-- this with something that allows anonymising, and nothing else.
CREATE FUNCTION "activity_entries_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'activity_entries is append-only';
END;
$$;
CREATE TRIGGER "activity_entries_no_change" BEFORE UPDATE OR DELETE ON "activity_entries"
  FOR EACH ROW EXECUTE FUNCTION "activity_entries_append_only"();
CREATE TRIGGER "activity_entries_no_truncate" BEFORE TRUNCATE ON "activity_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION "activity_entries_append_only"();
