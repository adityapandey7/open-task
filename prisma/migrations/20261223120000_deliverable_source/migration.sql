-- E10 S89: a photo or file that came by WhatsApp points at its message, so the version can show
-- where it came from and open the message. Null for every other version.
ALTER TABLE "deliverables" ADD COLUMN "source_message_id" TEXT;

ALTER TABLE "deliverables" ADD CONSTRAINT "deliverables_workspace_id_source_message_id_fkey" FOREIGN KEY ("workspace_id", "source_message_id") REFERENCES "inbound_messages"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
