-- E11 S92: what a person agreed to, or withdrew, and when. Global (a person is in
-- one workspace today, but consent belongs to the person) and append-only. There
-- is deliberately no foreign key to users: nothing may cascade into this table.
CREATE TYPE "ConsentKind" AS ENUM ('PRIVACY_NOTICE', 'WHATSAPP');
CREATE TYPE "ConsentAction" AS ENUM ('ACCEPTED', 'GRANTED', 'WITHDRAWN');

CREATE TABLE "consent_records" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "kind" "ConsentKind" NOT NULL,
    "action" "ConsentAction" NOT NULL,
    "version" INTEGER NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consent_records_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "consent_records_user_id_kind_recorded_at_idx" ON "consent_records"("user_id", "kind", "recorded_at");

-- A notice is accepted, never granted or withdrawn; WhatsApp is granted or
-- withdrawn, never accepted. A version starts at 1.
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_action_check"
  CHECK (
    ("kind" = 'PRIVACY_NOTICE' AND "action" = 'ACCEPTED')
    OR ("kind" = 'WHATSAPP' AND "action" IN ('GRANTED', 'WITHDRAWN'))
  );
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_version_check"
  CHECK ("version" >= 1);

-- The history is the evidence: no row is ever changed or removed.
CREATE FUNCTION "consent_records_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'consent_records is append-only';
END;
$$;
CREATE TRIGGER "consent_records_no_change" BEFORE UPDATE OR DELETE ON "consent_records"
  FOR EACH ROW EXECUTE FUNCTION "consent_records_append_only"();
CREATE TRIGGER "consent_records_no_truncate" BEFORE TRUNCATE ON "consent_records"
  FOR EACH STATEMENT EXECUTE FUNCTION "consent_records_append_only"();
