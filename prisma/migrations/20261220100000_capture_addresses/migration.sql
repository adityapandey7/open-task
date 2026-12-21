-- E10 S80: forwarding addresses, allowed senders and inbound messages (the last
-- is filled by S81; the S80 screen only reads it).

-- CreateEnum
CREATE TYPE "AllowedSenderKind" AS ENUM ('EMAIL', 'DOMAIN', 'PHONE');

-- CreateEnum
CREATE TYPE "InboundChannel" AS ENUM ('EMAIL', 'WHATSAPP');

-- CreateEnum
CREATE TYPE "InboundOutcome" AS ENUM ('CREATED', 'UPDATED', 'REPORTED', 'UNMATCHED', 'REJECTED_SENDER', 'REJECTED_ADDRESS', 'DUPLICATE');

-- CreateTable
CREATE TABLE "capture_addresses" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "project_id" TEXT,
    "token" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rotated_at" TIMESTAMPTZ(3),

    CONSTRAINT "capture_addresses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "allowed_senders" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "kind" "AllowedSenderKind" NOT NULL,
    "value" TEXT NOT NULL,
    "client_id" TEXT,
    "membership_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "allowed_senders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inbound_messages" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "channel" "InboundChannel" NOT NULL,
    "external_id" TEXT,
    "dedupe_key" TEXT NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL,
    "sender_hash" TEXT NOT NULL,
    "outcome" "InboundOutcome" NOT NULL,
    "reason" TEXT,
    "address_id" TEXT,
    "task_id" TEXT,
    "subject" TEXT,
    "body" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inbound_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "capture_addresses_token_key" ON "capture_addresses"("token");

-- CreateIndex
CREATE UNIQUE INDEX "capture_addresses_workspace_id_id_key" ON "capture_addresses"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "capture_addresses_workspace_id_project_id_key" ON "capture_addresses"("workspace_id", "project_id");

-- One workspace address per workspace: a null project is distinct in the unique
-- index above, so this partial index closes that gap.
CREATE UNIQUE INDEX "capture_addresses_one_workspace_address" ON "capture_addresses"("workspace_id") WHERE "project_id" IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "allowed_senders_workspace_id_id_key" ON "allowed_senders"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "allowed_senders_workspace_id_kind_value_key" ON "allowed_senders"("workspace_id", "kind", "value");

-- CreateIndex
CREATE UNIQUE INDEX "inbound_messages_dedupe_key_key" ON "inbound_messages"("dedupe_key");

-- CreateIndex
CREATE INDEX "inbound_messages_workspace_id_outcome_received_at_idx" ON "inbound_messages"("workspace_id", "outcome", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "inbound_messages_workspace_id_id_key" ON "inbound_messages"("workspace_id", "id");

-- AddForeignKey
ALTER TABLE "capture_addresses" ADD CONSTRAINT "capture_addresses_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capture_addresses" ADD CONSTRAINT "capture_addresses_workspace_id_project_id_fkey" FOREIGN KEY ("workspace_id", "project_id") REFERENCES "projects"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "allowed_senders" ADD CONSTRAINT "allowed_senders_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "allowed_senders" ADD CONSTRAINT "allowed_senders_workspace_id_client_id_fkey" FOREIGN KEY ("workspace_id", "client_id") REFERENCES "client_companies"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "allowed_senders" ADD CONSTRAINT "allowed_senders_workspace_id_membership_id_fkey" FOREIGN KEY ("workspace_id", "membership_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inbound_messages" ADD CONSTRAINT "inbound_messages_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inbound_messages" ADD CONSTRAINT "inbound_messages_workspace_id_address_id_fkey" FOREIGN KEY ("workspace_id", "address_id") REFERENCES "capture_addresses"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inbound_messages" ADD CONSTRAINT "inbound_messages_workspace_id_task_id_fkey" FOREIGN KEY ("workspace_id", "task_id") REFERENCES "tasks"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
