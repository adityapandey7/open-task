-- AlterEnum
ALTER TYPE "ChangeSource" ADD VALUE 'AUTOMATIC';

-- CreateEnum
CREATE TYPE "ApprovalMessageKind" AS ENUM ('REQUEST', 'REMINDER', 'ALERT');

-- AlterTable
ALTER TABLE "approvals" ADD COLUMN     "reminder_handled_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "approval_messages" ADD COLUMN     "kind" "ApprovalMessageKind" NOT NULL DEFAULT 'REQUEST',
ADD COLUMN     "logged_state" TEXT;

-- DropIndex
DROP INDEX "approval_messages_workspace_id_approval_id_membership_id_ch_key";

-- CreateIndex
CREATE UNIQUE INDEX "approval_messages_workspace_id_approval_id_membership_id_ch_key" ON "approval_messages"("workspace_id", "approval_id", "membership_id", "channel", "kind");

-- A reminder to someone whose access ended is recorded with nothing queued.
ALTER TABLE "approval_messages" DROP CONSTRAINT "approval_messages_skip_rule";
ALTER TABLE "approval_messages" ADD CONSTRAINT "approval_messages_skip_rule" CHECK (
  "skipped_reason" IS NULL
  OR ("skipped_reason" = 'no-consent' AND "channel" = 'WHATSAPP')
  OR ("skipped_reason" = 'deactivated' AND "kind" = 'REMINDER')
);
