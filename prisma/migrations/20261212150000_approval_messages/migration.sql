-- CreateEnum
CREATE TYPE "ApprovalMessageChannel" AS ENUM ('EMAIL', 'WHATSAPP');

-- CreateTable
CREATE TABLE "approval_messages" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "approval_id" TEXT NOT NULL,
    "membership_id" TEXT NOT NULL,
    "channel" "ApprovalMessageChannel" NOT NULL,
    "outbox_id" TEXT,
    "skipped_reason" TEXT,
    "retried_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approval_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "approval_messages_workspace_id_membership_id_idx" ON "approval_messages"("workspace_id", "membership_id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_messages_workspace_id_id_key" ON "approval_messages"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_messages_workspace_id_approval_id_membership_id_ch_key" ON "approval_messages"("workspace_id", "approval_id", "membership_id", "channel");

-- AddForeignKey
ALTER TABLE "approval_messages" ADD CONSTRAINT "approval_messages_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_messages" ADD CONSTRAINT "approval_messages_workspace_id_approval_id_fkey" FOREIGN KEY ("workspace_id", "approval_id") REFERENCES "approvals"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_messages" ADD CONSTRAINT "approval_messages_workspace_id_membership_id_fkey" FOREIGN KEY ("workspace_id", "membership_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Either a queued message or a reason it was not queued, never both or neither.
ALTER TABLE "approval_messages" ADD CONSTRAINT "approval_messages_queued_or_skipped" CHECK (("outbox_id" IS NULL) <> ("skipped_reason" IS NULL));

-- Only WhatsApp is ever skipped, and only for want of consent.
ALTER TABLE "approval_messages" ADD CONSTRAINT "approval_messages_skip_rule" CHECK ("skipped_reason" IS NULL OR ("skipped_reason" = 'no-consent' AND "channel" = 'WHATSAPP'));
