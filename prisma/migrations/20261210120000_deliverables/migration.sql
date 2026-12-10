-- CreateEnum
CREATE TYPE "DeliverableKind" AS ENUM ('FILE', 'LINK');

-- CreateTable
CREATE TABLE "deliverables" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "kind" "DeliverableKind" NOT NULL,
    "url" TEXT,
    "file_name" TEXT,
    "size" INTEGER,
    "storage_key" TEXT,
    "added_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deliverables_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "deliverables_storage_key_key" ON "deliverables"("storage_key");

-- CreateIndex
CREATE UNIQUE INDEX "deliverables_workspace_id_id_key" ON "deliverables"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "deliverables_workspace_id_task_id_key" ON "deliverables"("workspace_id", "task_id");

-- AddForeignKey
ALTER TABLE "deliverables" ADD CONSTRAINT "deliverables_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliverables" ADD CONSTRAINT "deliverables_workspace_id_task_id_fkey" FOREIGN KEY ("workspace_id", "task_id") REFERENCES "tasks"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliverables" ADD CONSTRAINT "deliverables_workspace_id_added_by_id_fkey" FOREIGN KEY ("workspace_id", "added_by_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Not expressible in the Prisma schema.
ALTER TABLE "deliverables" ADD CONSTRAINT "deliverables_one_kind" CHECK (
  CASE "kind"
    WHEN 'FILE' THEN "url" IS NULL
      AND "file_name" IS NOT NULL AND char_length("file_name") BETWEEN 1 AND 200
      AND "size" IS NOT NULL AND "size" BETWEEN 1 AND 26214400
      AND "storage_key" IS NOT NULL AND "storage_key" ~ '^[a-f0-9]{32}$'
    ELSE "file_name" IS NULL AND "size" IS NULL AND "storage_key" IS NULL
      AND "url" IS NOT NULL AND "url" ~ '^https?://' AND char_length("url") <= 2000
  END
);
