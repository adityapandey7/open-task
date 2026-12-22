-- E10 S87, S88: WhatsApp due-date reminders and replies.
-- A reminder's provider message id and task, so that a quoted reply names the task.
ALTER TABLE "outbound_whatsapp" ADD COLUMN "task_id" TEXT;
ALTER TABLE "outbound_whatsapp" ADD COLUMN "provider_message_id" TEXT;
CREATE INDEX "outbound_whatsapp_provider_message_id_idx" ON "outbound_whatsapp"("provider_message_id");

-- The consent text that says replies are read was reviewed (until then replies are ignored).
ALTER TABLE "users" ADD COLUMN "whatsapp_replies_reviewed_at" TIMESTAMPTZ(3);

-- The Due-date reminder choice and its "morning before as well" setting.
ALTER TYPE "NotificationPreferenceEvent" ADD VALUE IF NOT EXISTS 'DUE_REMINDER';
ALTER TYPE "NotificationPreferenceEvent" ADD VALUE IF NOT EXISTS 'DUE_REMINDER_EVE';
