-- E11 S96: how often this email was accepted by the provider but did not arrive.
-- It is part of the key an email is sent with, so that sending again after a
-- bounce is a new email to the provider, and an old bounce notice changes nothing.
ALTER TABLE "outbound_emails" ADD COLUMN "bounces" INTEGER NOT NULL DEFAULT 0;
