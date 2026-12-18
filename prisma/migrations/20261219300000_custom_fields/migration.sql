-- E08 S68: custom field definitions and dropdown options. Values come with S69.

-- CreateEnum
CREATE TYPE "CustomFieldType" AS ENUM ('TEXT', 'NUMBER', 'DATE', 'DROPDOWN');

-- CreateTable
CREATE TABLE "custom_fields" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" CITEXT NOT NULL,
    "type" "CustomFieldType" NOT NULL,
    "position" INTEGER NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by_id" TEXT,
    "create_key" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "custom_fields_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "custom_fields_name_check" CHECK (char_length("name") BETWEEN 1 AND 60 AND btrim("name") <> '')
);

-- CreateTable
CREATE TABLE "custom_field_options" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "field_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "retired_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "custom_field_options_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "custom_field_options_name_check" CHECK (char_length("name") BETWEEN 1 AND 60 AND btrim("name") <> '')
);

-- CreateIndex
CREATE UNIQUE INDEX "custom_fields_workspace_id_id_key" ON "custom_fields"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "custom_fields_workspace_id_name_key" ON "custom_fields"("workspace_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "custom_fields_workspace_id_create_key_key" ON "custom_fields"("workspace_id", "create_key");

-- CreateIndex
CREATE INDEX "custom_fields_workspace_id_position_idx" ON "custom_fields"("workspace_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "custom_field_options_workspace_id_id_key" ON "custom_field_options"("workspace_id", "id");

-- CreateIndex
CREATE INDEX "custom_field_options_workspace_id_field_id_position_idx" ON "custom_field_options"("workspace_id", "field_id", "position");

-- AddForeignKey
ALTER TABLE "custom_fields" ADD CONSTRAINT "custom_fields_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_field_options" ADD CONSTRAINT "custom_field_options_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_field_options" ADD CONSTRAINT "custom_field_options_workspace_id_field_id_fkey" FOREIGN KEY ("workspace_id", "field_id") REFERENCES "custom_fields"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
