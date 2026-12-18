-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "parent_id" TEXT;

-- CreateIndex
CREATE INDEX "tasks_workspace_id_parent_id_idx" ON "tasks"("workspace_id", "parent_id");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspace_id_parent_id_fkey" FOREIGN KEY ("workspace_id", "parent_id") REFERENCES "tasks"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A subtask is a real task under one parent (E08 S64). The database keeps the
-- rules true however a row is written: one level only (a task that has
-- subtasks cannot become a subtask, and a subtask cannot have subtasks), the
-- same client as the parent, and a Shared subtask only under a Shared parent.
-- The same holds the other way round: a parent cannot change client or become
-- Internal while a subtask would break the rule.
CREATE FUNCTION "tasks_check_subtask"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  p RECORD;
BEGIN
  IF NEW."parent_id" IS NOT NULL THEN
    IF NEW."parent_id" = NEW."id" THEN
      RAISE EXCEPTION 'A task cannot be its own subtask.'
        USING ERRCODE = '23514', CONSTRAINT = 'tasks_subtask_rules';
    END IF;
    SELECT t."parent_id", t."client_id", t."visibility" INTO p
      FROM "tasks" t
      WHERE t."workspace_id" = NEW."workspace_id" AND t."id" = NEW."parent_id";
    IF FOUND THEN
      IF p."parent_id" IS NOT NULL THEN
        RAISE EXCEPTION 'A subtask cannot have subtasks.'
          USING ERRCODE = '23514', CONSTRAINT = 'tasks_subtask_rules';
      END IF;
      IF TG_OP = 'UPDATE' AND EXISTS (
        SELECT 1 FROM "tasks" c
        WHERE c."workspace_id" = NEW."workspace_id" AND c."parent_id" = NEW."id"
      ) THEN
        RAISE EXCEPTION 'A task that has subtasks cannot become a subtask.'
          USING ERRCODE = '23514', CONSTRAINT = 'tasks_subtask_rules';
      END IF;
      IF NEW."client_id" IS DISTINCT FROM p."client_id" THEN
        RAISE EXCEPTION 'A subtask has the client of its parent.'
          USING ERRCODE = '23514', CONSTRAINT = 'tasks_subtask_rules';
      END IF;
      IF NEW."visibility" = 'SHARED' AND p."visibility" <> 'SHARED' THEN
        RAISE EXCEPTION 'A Shared subtask needs a Shared parent.'
          USING ERRCODE = '23514', CONSTRAINT = 'tasks_subtask_rules';
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW."client_id" IS DISTINCT FROM OLD."client_id" AND EXISTS (
      SELECT 1 FROM "tasks" c
      WHERE c."workspace_id" = NEW."workspace_id" AND c."parent_id" = NEW."id"
    ) THEN
      RAISE EXCEPTION 'A task with subtasks cannot change client.'
        USING ERRCODE = '23514', CONSTRAINT = 'tasks_subtask_rules';
    END IF;
    IF NEW."visibility" = 'INTERNAL' AND OLD."visibility" = 'SHARED' AND EXISTS (
      SELECT 1 FROM "tasks" c
      WHERE c."workspace_id" = NEW."workspace_id" AND c."parent_id" = NEW."id"
        AND c."visibility" = 'SHARED'
    ) THEN
      RAISE EXCEPTION 'A task with Shared subtasks cannot become Internal.'
        USING ERRCODE = '23514', CONSTRAINT = 'tasks_subtask_rules';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "tasks_subtask_rules" BEFORE INSERT OR UPDATE OF "parent_id", "client_id", "visibility" ON "tasks"
  FOR EACH ROW EXECUTE FUNCTION "tasks_check_subtask"();
