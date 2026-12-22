-- E10 S88: a reported "Done" can come by WhatsApp as well as by email; the task says which.
ALTER TABLE "tasks" ADD COLUMN "reported_done_via" "ChangeSource";
