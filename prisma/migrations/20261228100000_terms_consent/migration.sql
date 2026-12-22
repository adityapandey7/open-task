-- E01 S102: agreeing to the Terms of use at sign-up.
ALTER TYPE "ConsentKind" ADD VALUE 'TERMS';

-- The Terms are accepted, like the notice. Compared as text: a value added to an
-- enum cannot be used as one in the transaction that adds it.
ALTER TABLE "consent_records" DROP CONSTRAINT "consent_records_action_check";
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_action_check"
  CHECK (
    ("kind"::text IN ('PRIVACY_NOTICE', 'TERMS') AND "action" = 'ACCEPTED')
    OR ("kind"::text = 'WHATSAPP' AND "action" IN ('GRANTED', 'WITHDRAWN'))
  );

-- The version ticked on the form, kept until the link in the email is used. Null
-- only for a request made before this column.
ALTER TABLE "sign_up_requests" ADD COLUMN     "terms_version" INTEGER;
ALTER TABLE "sign_up_requests" ADD CONSTRAINT "sign_up_requests_terms_version_check"
  CHECK ("terms_version" >= 1);
