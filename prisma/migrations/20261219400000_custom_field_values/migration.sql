-- E08 S69: what a task holds for a custom field. One row per task and field,
-- present only while a value is set, in the one typed column of the field's type.

-- CreateTable
CREATE TABLE "custom_field_values" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "field_id" TEXT NOT NULL,
    "text_value" TEXT,
    "number_value" DECIMAL(14,2),
    "date_value" DATE,
    "option_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "custom_field_values_pkey" PRIMARY KEY ("id"),
    -- Exactly one typed column is set, and text is 1 to 200 characters.
    CONSTRAINT "custom_field_values_one_column_check" CHECK (num_nonnulls("text_value", "number_value", "date_value", "option_id") = 1),
    CONSTRAINT "custom_field_values_text_check" CHECK ("text_value" IS NULL OR (char_length("text_value") BETWEEN 1 AND 200 AND btrim("text_value") <> '')),
    CONSTRAINT "custom_field_values_date_check" CHECK ("date_value" IS NULL OR "date_value" BETWEEN DATE '2000-01-01' AND DATE '2099-12-31')
);

-- CreateIndex
CREATE UNIQUE INDEX "custom_field_values_workspace_id_id_key" ON "custom_field_values"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "custom_field_values_workspace_id_task_id_field_id_key" ON "custom_field_values"("workspace_id", "task_id", "field_id");

-- CreateIndex
CREATE INDEX "custom_field_values_workspace_id_field_id_number_value_idx" ON "custom_field_values"("workspace_id", "field_id", "number_value");

-- CreateIndex
CREATE INDEX "custom_field_values_workspace_id_field_id_date_value_idx" ON "custom_field_values"("workspace_id", "field_id", "date_value");

-- CreateIndex
CREATE INDEX "custom_field_values_workspace_id_field_id_option_id_idx" ON "custom_field_values"("workspace_id", "field_id", "option_id");

-- AddForeignKey
ALTER TABLE "custom_field_values" ADD CONSTRAINT "custom_field_values_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_field_values" ADD CONSTRAINT "custom_field_values_workspace_id_task_id_fkey" FOREIGN KEY ("workspace_id", "task_id") REFERENCES "tasks"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_field_values" ADD CONSTRAINT "custom_field_values_workspace_id_field_id_fkey" FOREIGN KEY ("workspace_id", "field_id") REFERENCES "custom_fields"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_field_values" ADD CONSTRAINT "custom_field_values_workspace_id_option_id_fkey" FOREIGN KEY ("workspace_id", "option_id") REFERENCES "custom_field_options"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
