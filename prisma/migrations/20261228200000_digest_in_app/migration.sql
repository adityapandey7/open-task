-- S140: the daily summary also shows in the bell. It is about the person's own
-- day, so it has neither a task nor a rule.
-- AlterEnum
ALTER TYPE "NotificationEvent" ADD VALUE IF NOT EXISTS 'DAILY_DIGEST';

-- The event is compared as text because a new enum value cannot be used in the
-- transaction that adds it.
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_task_or_rule_check";
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_task_or_rule_check" CHECK ("task_id" IS NOT NULL OR "recurrence_rule_id" IS NOT NULL OR "event"::text IN ('TEMPLATE_MODE', 'DAILY_DIGEST'));
