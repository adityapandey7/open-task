-- E11 S142: a new email address that waits for its owner to confirm it, and the
-- names and addresses a person had before. Both go with the user.

-- CreateTable
CREATE TABLE "email_changes" (
    "token_hash" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "email_failed" BOOLEAN NOT NULL DEFAULT false,
    "expires" TIMESTAMPTZ(3) NOT NULL,
    "consumed_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_changes_pkey" PRIMARY KEY ("token_hash")
);

-- CreateTable
CREATE TABLE "former_details" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" TEXT,
    "email" TEXT,
    "replaced_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "former_details_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "email_changes_user_id_idx" ON "email_changes"("user_id");

-- CreateIndex
CREATE INDEX "former_details_user_id_idx" ON "former_details"("user_id");

-- AddForeignKey
ALTER TABLE "email_changes" ADD CONSTRAINT "email_changes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "former_details" ADD CONSTRAINT "former_details_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Not in the Prisma schema, which cannot express them: at most one address waits
-- for each person, and addresses are lower case, as in "users".
CREATE UNIQUE INDEX "email_changes_one_open" ON "email_changes"("user_id")
    WHERE "consumed_at" IS NULL AND "cancelled_at" IS NULL;
ALTER TABLE "email_changes" ADD CONSTRAINT "email_changes_email_lowercase" CHECK ("email" = lower("email"));
ALTER TABLE "former_details" ADD CONSTRAINT "former_details_email_lowercase" CHECK ("email" = lower("email"));
