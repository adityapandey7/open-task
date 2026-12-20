-- E09 S75: the column mapping a person chose for an uploaded spreadsheet.
-- `mapping` has one entry per column (a task field key, or '' for "do not
-- import"); `fixes` holds "field<TAB>value<TAB>id" entries for the values the
-- person pointed at an existing client, person or status.
ALTER TABLE "import_batches" ADD COLUMN "mapping" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "date_order" TEXT,
ADD COLUMN "fixes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "mapped_at" TIMESTAMPTZ(3);

-- The date order is one of two words, or not chosen.
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_date_order_check"
  CHECK ("date_order" IS NULL OR "date_order" IN ('dmy', 'mdy'));
