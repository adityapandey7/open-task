-- AlterTable
ALTER TABLE "users" ADD COLUMN     "phone" TEXT,
ADD COLUMN     "whatsapp_opt_in_at" TIMESTAMPTZ(3),
ADD COLUMN     "whatsapp_opt_out_at" TIMESTAMPTZ(3);

-- A stored number is E.164: "+", a country code that does not start with 0, up
-- to 15 digits in all.
ALTER TABLE "users" ADD CONSTRAINT "users_phone_e164" CHECK ("phone" IS NULL OR "phone" ~ '^\+[1-9][0-9]{7,14}$');

-- WhatsApp cannot be on without a number. "On" means opted in with no opt-out at
-- or after the opt-in; the history of an earlier opt-in is kept when a number is
-- removed, so only the current state needs a phone.
ALTER TABLE "users" ADD CONSTRAINT "users_whatsapp_needs_phone" CHECK (
  "phone" IS NOT NULL
  OR "whatsapp_opt_in_at" IS NULL
  OR ("whatsapp_opt_out_at" IS NOT NULL AND "whatsapp_opt_out_at" >= "whatsapp_opt_in_at")
);
