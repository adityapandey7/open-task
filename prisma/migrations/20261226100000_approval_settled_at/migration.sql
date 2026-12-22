-- E04 / S116: when a request stopped waiting, whatever the reason.

-- AlterTable
ALTER TABLE "approvals" ADD COLUMN     "settled_at" TIMESTAMPTZ(3);

-- Backfill: a decided request was settled when it was decided. Exact.
UPDATE "approvals" SET "settled_at" = "decided_at"
WHERE "status" IN ('APPROVED', 'CHANGES_REQUESTED');

-- Backfill: a withdrawn or replaced request never recorded its time. The best
-- evidence there is, in this order:
--   1. Withdrawn: the task's history entry of the withdrawal, written in the same
--      transaction. Exact to a few milliseconds. Only one request waits on a task
--      at a time, so the entry falls between this request and the next one.
--   2. The last of its no-login links to be revoked: closing a request revokes
--      them. Exact, unless every link had already been revoked (a recipient's
--      personal data was erased), which makes it too early. APPROXIMATE.
--   3. The next request on the same task, which could only be sent once this one
--      no longer waited; for a replaced request, the one that replaced it.
--      APPROXIMATE: a withdrawn request may have closed well before that.
--   4. Replaced: when the newer version was shared with the client, if that was
--      after this request was sent (the date shown until now). APPROXIMATE.
--   5. Nothing is known: when it was sent. APPROXIMATE, the earliest it can be.
UPDATE "approvals" a SET "settled_at" = COALESCE(
  CASE WHEN a."superseded_by_version" IS NULL THEN (
    SELECT min(e."created_at")
    FROM "activity_entries" e
    WHERE e."workspace_id" = a."workspace_id"
      AND e."entity_type" = 'task'
      AND e."entity_id" = a."task_id"
      AND e."field" = 'approval'
      AND e."new_value" LIKE 'withdrawn:%'
      AND e."created_at" >= a."requested_at"
      AND e."created_at" <= COALESCE((
        SELECT min(n."requested_at")
        FROM "approvals" n
        WHERE n."workspace_id" = a."workspace_id"
          AND n."task_id" = a."task_id"
          AND n."requested_at" > a."requested_at"
      ), 'infinity')
  ) END,
  (
    SELECT max(l."revoked_at")
    FROM "approval_link_tokens" l
    WHERE l."workspace_id" = a."workspace_id" AND l."approval_id" = a."id"
  ),
  (
    SELECT min(n."requested_at")
    FROM "approvals" n
    WHERE n."workspace_id" = a."workspace_id"
      AND n."task_id" = a."task_id"
      AND n."requested_at" > a."requested_at"
  ),
  (
    SELECT d."shared_at"
    FROM "deliverables" d
    WHERE d."workspace_id" = a."workspace_id"
      AND d."task_id" = a."task_id"
      AND d."version" = a."superseded_by_version"
      AND d."shared_at" >= a."requested_at"
  ),
  a."requested_at"
)
WHERE a."status" = 'SUPERSEDED';

-- The app writes settled_at with the status. This is the net under it: a write
-- that closes a request without saying when (a path written later, or the
-- previous release while this one is rolled out) is stamped, never refused.
CREATE FUNCTION "approvals_stamp_settled"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" <> 'PENDING' AND NEW."settled_at" IS NULL THEN
    NEW."settled_at" := COALESCE(NEW."decided_at", clock_timestamp());
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "approvals_settled" BEFORE INSERT OR UPDATE OF "status" ON "approvals"
  FOR EACH ROW EXECUTE FUNCTION "approvals_stamp_settled"();

-- A waiting request has no such time; every other one does.
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_settled_recorded" CHECK (
  ("status" = 'PENDING') = ("settled_at" IS NULL)
);
